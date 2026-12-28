import { getMailDb } from '../utils/db-accessor.js';
import { safeObjectHeaders } from '../utils/object-response.js';
import safeLogger from '../utils/safe-logger.js';

// A1 compatibility ceiling, NOT an approved production upload or concurrency budget.
export const MAX_PROTECTED_ATTACHMENT_BYTES = 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PHYSICAL_PREFIX = 'attachment-objects/v1/';
const KID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const positiveId = value => Number.isSafeInteger(value) && value > 0;
let readingProtectedObject = false;

function decodeBase64(value, length) {
	if (typeof value !== 'string' || value.length !== Math.ceil(length / 3) * 4) throw new Error();
	const binary = atob(value);
	if (binary.length !== length || btoa(binary) !== value) throw new Error();
	return Uint8Array.from(binary, ch => ch.charCodeAt(0));
}

async function unwrapAttachmentKey(env, object) {
	// Never look up env[kid], cache across bindings, try unrelated versions or
	// derive a fallback key from credentials for other features.
	const registry = JSON.parse(env.attachment_keyring);
	if (!Array.isArray(registry) || !registry.length || registry.length > 64) throw new Error();
	const seen = new Set();
	const keys = new Set();
	const unrelated = [env.jwt_secret, env.init_secret, env.scheduled_secret, env.totp_enc_key,
		env.email_enc_key, env.previous_email_enc_key, env.storage_enc_key, env.previous_storage_enc_key,
		env.byo_storage_enc_key, env.previous_byo_storage_enc_key, env.oauth_client_enc_key];
	let selected;
	for (const { kid, kekB64 } of registry) {
		if (typeof kid !== 'string' || !KID.test(kid) || seen.has(kid) || keys.has(kekB64)
			|| unrelated.some(value => typeof value === 'string' && value.trim() === kekB64)) throw new Error();
		seen.add(kid);
		keys.add(kekB64);
		const bytes = decodeBase64(kekB64, 32);
		if (kid === object.kid) selected = bytes;
	}
	if (!selected) throw new Error();
	const kek = await crypto.subtle.importKey('raw', selected, 'AES-KW', false, ['unwrapKey']);
	return crypto.subtle.unwrapKey('raw', decodeBase64(object.wrapped_dek, 40), kek, 'AES-KW',
		{ name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}

// Never call arrayBuffer() on an unbounded backend response. A lying or absent
// Content-Length cannot cause us to accumulate more than the checked D1 size.
async function readExactly(stream, size) {
	const reader = stream.getReader();
	const bytes = new Uint8Array(size);
	let offset = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!(value instanceof Uint8Array) || value.byteLength > size - offset) throw new Error();
			bytes.set(value, offset);
			offset += value.byteLength;
		}
		if (offset !== size) throw new Error();
		return bytes;
	} catch (error) {
		await reader.cancel().catch(() => {});
		throw error;
	} finally {
		reader.releaseLock();
	}
}

async function activeObject(db, row) {
	const { results } = await db.prepare(`SELECT o.* FROM attachment_object o
		JOIN attachments a ON a.object_ref=o.object_ref AND a.storage_format=o.format
			AND a.user_id=o.user_id AND a.account_id=o.account_id AND a.size=o.plain_bytes
		JOIN email m ON m.email_id=a.email_id AND m.user_id=a.user_id AND m.account_id=a.account_id
		JOIN account b ON b.account_id=m.account_id AND b.user_id=m.user_id AND b.is_del=0 AND b.status=0
		WHERE a.att_id=? AND a.email_id=? AND a.user_id=? AND a.account_id=? AND a.key=?
			AND o.object_ref=? AND o.state='active' LIMIT 2`)
		.bind(row.att_id, row.email_id, row.user_id, row.account_id, row.key, row.object_ref).all();
	const object = results[0];
	if (results.length !== 1 || object.format !== 'aead_v1' || !positiveId(object.generation)
		|| typeof object.physical_key !== 'string' || !object.physical_key.startsWith(PHYSICAL_PREFIX)
		|| !UUID.test(object.physical_key.slice(PHYSICAL_PREFIX.length))
		|| !Number.isSafeInteger(object.plain_bytes) || object.plain_bytes < 0
		|| object.plain_bytes > MAX_PROTECTED_ATTACHMENT_BYTES || object.stored_bytes !== object.plain_bytes + 16) {
		throw new Error();
	}
	return object;
}

/**
 * Only an explicit, unambiguous legacy record permits a logical-key GET. The
 * existing v2 capability binds key + user, not the attachment id. Reject a
 * collision involving a protected row rather than selecting an arbitrary file.
 * Copy/forward paths cannot consume protected bytes before A2.
 */
export async function readAttachment(c, key, userId, openProtectedStream) {
	let reason = 'metadata';
	try {
		const db = getMailDb(c);
		const { results } = await db.prepare(`SELECT att_id, email_id, user_id, account_id, key, filename,
			mime_type, content_id, disposition, storage_format, object_ref FROM attachments
			WHERE key=? AND user_id=? ORDER BY CASE WHEN storage_format='legacy' AND object_ref IS NULL
			THEN 1 ELSE 0 END, att_id LIMIT 2`).bind(key, userId ?? 0).all();
		const row = results[0];
		if (row?.storage_format === 'legacy' && row.object_ref === null) return { filename: row.filename };
		if (results.length !== 1 || row.storage_format !== 'aead_v1' || !UUID.test(row.object_ref)
			|| !positiveId(userId) || row.user_id !== userId || !positiveId(row.account_id)
			|| !positiveId(row.email_id) || !positiveId(row.att_id) || !openProtectedStream) throw new Error();

		const object = await activeObject(db, row);
		reason = 'capacity';
		if (readingProtectedObject) throw new Error();
		readingProtectedObject = true;
		try {
			reason = 'envelope';
			const iv = decodeBase64(object.iv, 12);
			const key = await unwrapAttachmentKey(c.env, object);
			const additionalData = new TextEncoder().encode(JSON.stringify([
				'epomail:attachment:v1', row.object_ref, object.generation, row.user_id, row.account_id
			]));
			reason = 'storage';
			const stream = await openProtectedStream(object.backend, object.physical_key);
			const ciphertext = await readExactly(stream, object.stored_bytes);
			reason = 'authentication';
			const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData, tagLength: 128 }, key, ciphertext);
			if (bytes.byteLength !== object.plain_bytes) throw new Error();
			return { response: new Response(bytes, { headers: safeObjectHeaders({
				filename: row.filename, contentType: row.mime_type,
				contentDisposition: row.content_id && row.disposition === 'inline' ? 'inline' : 'attachment'
			}) }) };
		} finally {
			readingProtectedObject = false;
		}
	} catch {
		safeLogger.warn('attachment_read_failed', { reason });
		throw new Error('Attachment unavailable');
	}
}
