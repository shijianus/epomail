import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { dbInit } from '../src/init/init.js';
import { attachmentObject, attachmentStorage } from '../src/entity/att.js';
import { mailOrm } from '../src/entity/orm.js';
import worker from '../src/index.js';
import { MAX_PROTECTED_ATTACHMENT_BYTES } from '../src/service/attachment-protection-service.js';
import { readObjectForRequest } from '../src/service/object-serve-service.js';
import r2Service from '../src/service/r2-service.js';
import s3Service from '../src/service/s3-service.js';
import settingService from '../src/service/setting-service.js';
import safeLogger from '../src/utils/safe-logger.js';
import { buildSignedObjectUrl } from '../src/utils/object-token.js';

const uuid = () => crypto.randomUUID();
const randomId = () => crypto.getRandomValues(new Uint32Array(1))[0] + 1;
const randomBytes = n => crypto.getRandomValues(new Uint8Array(n));
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const oldTable = `CREATE TABLE attachments (
	att_id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, email_id INTEGER NOT NULL, account_id INTEGER NOT NULL,
	key TEXT NOT NULL, filename TEXT, mime_type TEXT, size INTEGER, disposition TEXT, content_id TEXT,
	type INTEGER DEFAULT 0, status TEXT DEFAULT '0', related TEXT, encoding TEXT, create_time TEXT DEFAULT CURRENT_TIMESTAMP
)`;

// These two test-only bindings do not contain the pool's default session tables.
async function tables(db) {
	const { results } = await db.prepare(`SELECT name FROM sqlite_master WHERE type='table'
		AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'`).all();
	return results.map(row => row.name);
}

async function isolated(run) {
	const db = env.NOTICE_MAIL_DB;
	const users = env.NOTICE_USER_DB;
	expect(await tables(db)).toEqual([]);
	expect(await tables(users)).toEqual([]);
	const keys = new Set();
	try {
		await run(db, users, keys);
	} finally {
		vi.restoreAllMocks();
		await Promise.all([...keys].map(key => env.kv.delete(key)));
		for (const d of [db, users]) {
			const created = await tables(d);
			if (created.length) await d.batch(created.map(name => d.prepare(`DROP TABLE "${name.replaceAll('"', '""')}"`)));
			expect(await tables(d)).toEqual([]);
		}
		for (const key of keys) expect(await env.kv.get(key, 'arrayBuffer')).toBeNull();
	}
}

async function checkSchema(db) {
	const info = (await db.prepare("PRAGMA table_info('attachments')").all()).results;
	expect(info.find(row => row.name === 'storage_format')).toMatchObject({ notnull: 1, dflt_value: "'legacy'" });
	expect(info.find(row => row.name === 'object_ref')).toMatchObject({ notnull: 0 });
	const indexes = (await db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all()).results;
	expect(indexes.map(row => row.name)).toEqual(expect.arrayContaining(['idx_attachments_object_ref',
		'idx_attachment_object_active', 'idx_attachment_object_cleanup', 'idx_attachment_object_kid']));
}

describe('A1 attachment schema', () => {
	it.each(['single', 'dual'])('bootstraps and repeats a %s database with one owner and six roles', mode => isolated(async (db, users, keys) => {
		const userDb = mode === 'single' ? db : users;
		const secret = uuid();
		const bindings = { ...env, init_secret: secret, admin: `${uuid()}@example.invalid`, admin_initial_password: uuid(),
			...(mode === 'single' ? { db } : { MAIL_DB: db, USER_DB: users }) };
		for (const key of ['roles_seeded_v2', 'oauth_app_seeded_v2', 'setting:']) keys.add(key);
		vi.spyOn(console, 'log').mockImplementation(() => {});
		for (let pass = 0; pass < 2; pass++) {
			const state = new Map();
			const result = await dbInit.init({ env: bindings,
				req: { method: 'POST', header: name => name === 'X-Init-Secret' ? secret : '' },
				get: key => state.get(key), set: (key, value) => state.set(key, value), text: body => body });
			expect(result).toBe('success');
			await checkSchema(db);
			expect((await userDb.prepare('SELECT role_code FROM role ORDER BY role_code').all()).results.map(r => r.role_code))
				.toEqual(['master', 'moderator', 'user_base', 'user_lv0', 'user_lv1', 'visitor']);
			expect(await userDb.prepare('SELECT COUNT(*) AS n FROM user').first()).toEqual({ n: 1 });
			expect(await db.prepare('SELECT COUNT(*) AS n FROM account WHERE email=?').bind(bindings.admin).first()).toEqual({ n: 1 });
			expect(await db.prepare('SELECT COUNT(*) AS n FROM attachment_object').first()).toEqual({ n: 0 });
		}
		expect((await tables(users)).filter(name => name.startsWith('attachment'))).toEqual([]);
	}), 60000);

	it.each(['neither', 'storage_format', 'object_ref'])('preserves a legacy row with %s already installed under concurrent upgrade', partial => isolated(async (db, users) => {
		const c = { env: { MAIL_DB: db, USER_DB: users } };
		const key = `attachments/${uuid()}`;
		await db.prepare(oldTable).run();
		await db.prepare('INSERT INTO attachments(user_id,email_id,account_id,key) VALUES(0,?,?,?)').bind(randomId(), randomId(), key).run();
		if (partial === 'storage_format') await db.prepare("ALTER TABLE attachments ADD COLUMN storage_format TEXT NOT NULL DEFAULT 'legacy'").run();
		if (partial === 'object_ref') await db.prepare('ALTER TABLE attachments ADD COLUMN object_ref TEXT').run();
		await Promise.all([dbInit.v3_33DB(c), dbInit.v3_33DB(c)]);
		await dbInit.v3_33DB(c);
		await checkSchema(db);
		expect(await db.prepare('SELECT key,storage_format,object_ref FROM attachments').first())
			.toEqual({ key, storage_format: 'legacy', object_ref: null });
		expect(await db.prepare('SELECT COUNT(*) AS n FROM attachment_object').first()).toEqual({ n: 0 });
	}));
});

// Independent producer for the v1 fixture. No wrapping/encryption code is shipped
// by the Worker, and the literal AAD bytes here do not use the reader's encoder.
async function withObject(run, { backend = 'KV', size = 31 } = {}) {
	return isolated(async (db, users, keys) => {
		const userId = randomId(), accountId = randomId(), emailId = randomId();
		const objectRef = uuid(), key = `attachments/${uuid()}`, kid = uuid();
		const physicalKey = `attachment-objects/v1/${uuid()}`;
		const filename = `檔案-${uuid()}.html`;
		const kekBytes = randomBytes(32), iv = randomBytes(12);
		const registry = [{ kid: uuid(), kekB64: b64(randomBytes(32)) }, { kid, kekB64: b64(kekBytes) }];
		const get = vi.fn((...args) => env.kv.get(...args));
		const legacy = vi.fn((...args) => env.kv.getWithMetadata(...args));
		const c = { env: { ...env, MAIL_DB: db, USER_DB: users, kv: { get, getWithMetadata: legacy },
			jwt_secret: uuid(), attachment_keyring: JSON.stringify(registry), orm_log: false } };
		const settings = { allMailMode: 0 };
		vi.spyOn(settingService, 'query').mockResolvedValue(settings);
		const warning = vi.spyOn(safeLogger, 'warn').mockImplementation(() => {});
		await users.prepare(`CREATE TABLE user(user_id INTEGER PRIMARY KEY, status INTEGER DEFAULT 0, is_del INTEGER DEFAULT 0,
			byo_storage_enabled INTEGER DEFAULT 0, byo_storage_config TEXT DEFAULT '{}')`).run();
		await users.prepare('INSERT INTO user(user_id) VALUES(?)').bind(userId).run();
		await db.batch([db.prepare(oldTable),
			db.prepare('CREATE TABLE email(email_id INTEGER PRIMARY KEY, user_id INTEGER, account_id INTEGER)'),
			db.prepare('CREATE TABLE account(account_id INTEGER PRIMARY KEY, user_id INTEGER, is_del INTEGER DEFAULT 0, status INTEGER DEFAULT 0)'),
			db.prepare('INSERT INTO email VALUES(?,?,?)').bind(emailId, userId, accountId),
			db.prepare('INSERT INTO account(account_id,user_id) VALUES(?,?)').bind(accountId, userId)]);
		await dbInit.v3_33DB(c);
		const generation = 7;
		const plaintext = new Uint8Array(size);
		for (let offset = 0; offset < size; offset += 65536) crypto.getRandomValues(plaintext.subarray(offset, offset + 65536));
		const kek = await crypto.subtle.importKey('raw', kekBytes, 'AES-KW', false, ['wrapKey']);
		const dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
		const wrappedDek = b64(await crypto.subtle.wrapKey('raw', dek, kek, 'AES-KW'));
		const additionalData = new TextEncoder().encode(`["epomail:attachment:v1","${objectRef}",${generation},${userId},${accountId}]`);
		const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData, tagLength: 128 }, dek, plaintext));
		const object = { objectRef, generation, userId, accountId, backend, physicalKey, format: 'aead_v1', kid,
			wrappedDek, iv: b64(iv), plainBytes: size, storedBytes: size + 16, state: 'active' };
		await mailOrm(c).insert(attachmentObject).values(object).run();
		await mailOrm(c).insert(attachmentStorage).values({ userId, accountId, emailId, key, objectRef, filename,
			mimeType: 'text/html', disposition: 'inline', size, storageFormat: object.format }).run();
		keys.add(key);
		keys.add(physicalKey);
		const decoy = uuid();
		await env.kv.put(key, decoy);
		if (backend === 'KV') await env.kv.put(physicalKey, ciphertext);
		const signed = await r2Service.getDownloadUrl(c, key, filename, userId);
		const url = new URL(signed, 'https://local.test');
		const read = () => readObjectForRequest(c, key, url);
		await run({ c, db, users, settings, get, legacy, warning, object, key, physicalKey, plaintext, ciphertext,
			decoy, read, registry, url, filename, userId, emailId, accountId });
	});
}

describe('A1 authenticated download', () => {
	it('keeps both modes readable after policy changes and never promotes a legacy object', () => withObject(async f => {
		const legacyKey = `attachments/${uuid()}`;
		try {
			await f.db.prepare('INSERT INTO attachments(user_id,email_id,account_id,key) VALUES(?,?,?,?)')
				.bind(f.userId, f.emailId, f.accountId, legacyKey).run();
			await env.kv.put(legacyKey, f.decoy);
			const url = new URL(await buildSignedObjectUrl(f.c, legacyKey, { userId: f.userId }), f.url);
			for (const mode of [0, 1, 2]) {
				f.settings.allMailMode = mode;
				const response = await f.read();
				expect(response.headers.get('Cache-Control')).toBe('private, no-store');
				expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
				expect(response.headers.get('Content-Type')).toBe('application/octet-stream');
				expect(response.headers.get('Content-Disposition')).toContain(encodeURIComponent(f.filename));
				expect(new Uint8Array(await response.arrayBuffer())).toEqual(f.plaintext);
				const old = await readObjectForRequest(f.c, legacyKey, url);
				expect(await old.text()).toBe(f.decoy);
			}
			expect(f.legacy).toHaveBeenCalledTimes(3);
			expect(await f.db.prepare('SELECT storage_format,object_ref FROM attachments WHERE key=?').bind(legacyKey).first())
				.toEqual({ storage_format: 'legacy', object_ref: null });
		} finally { await env.kv.delete(legacyKey); }
	}));

	it('serves the entire authenticated file through all three signed aliases, never a physical URL', () => withObject(async f => {
		expect(f.url.pathname).toBe(`/oss/${f.key}`);
		expect(f.url.href).not.toContain(f.physicalKey);
		expect(await r2Service.getDownloadUrl(f.c, f.physicalKey, null, f.userId)).toBeNull();
		for (const path of [`/oss/${f.key}`, `/api/oss/${f.key}`, `/${f.key}`]) {
			const response = await worker.fetch(new Request(new URL(path + f.url.search, f.url), { headers: { Range: 'bytes=0-1' } }), f.c.env, {});
			expect(response.status).toBe(200);
			expect(response.headers.get('Cache-Control')).toBe('private, no-store');
			expect(new Uint8Array(await response.arrayBuffer())).toEqual(f.plaintext);
		}
		expect(f.legacy).not.toHaveBeenCalled();
	}));

	it('blocks stale, unowned, unsigned and non-download reads before storage', () => withObject(async f => {
		expect(await readObjectForRequest(f.c, f.key, new URL(f.url.origin))).toBeNull();
		for (const userId of [0, f.userId + 1]) {
			const url = new URL(await buildSignedObjectUrl(f.c, f.key, { userId }), f.url);
			expect(await readObjectForRequest(f.c, f.key, url)).toBeNull();
		}
		await expect(r2Service.getObj(f.c, f.key, f.userId)).rejects.toThrow('Attachment unavailable');
		await f.users.prepare('UPDATE user SET status=1').run();
		expect(await f.read()).toBeNull();
		await f.users.prepare('UPDATE user SET status=0').run();
		await f.db.prepare('UPDATE email SET account_id=account_id+1').run();
		expect(await f.read()).toBeNull();
		await f.db.prepare('UPDATE email SET account_id=account_id-1').run();
		await f.db.prepare('UPDATE account SET user_id=user_id+1').run();
		expect(await f.read()).toBeNull();
		expect(f.get).not.toHaveBeenCalled();
		expect(f.legacy).not.toHaveBeenCalled();
	}));

	it('keeps orphaned legacy attachments on the explicit owner-zero route without any keyring', () => withObject(async f => {
		delete f.c.env.attachment_keyring;
		await f.db.prepare('DELETE FROM attachments').run();
		await f.db.prepare('INSERT INTO attachments(user_id,email_id,account_id,key) VALUES(0,?,0,?)').bind(randomId(), f.key).run();
		const url = new URL(await buildSignedObjectUrl(f.c, f.key, { userId: 0 }), f.url);
		expect(await (await readObjectForRequest(f.c, f.key, url)).text()).toBe(f.decoy);
		expect(f.get).not.toHaveBeenCalled();
	}));

	it('rejects duplicate generation, locator, active mapping and invalid format/reference pairs', () => withObject(async f => {
		const add = overrides => mailOrm(f.c).insert(attachmentObject).values({ ...f.object, ...overrides }).run();
		const next = { generation: f.object.generation + 1, physicalKey: `attachment-objects/v1/${uuid()}` };
		await expect(add({ physicalKey: next.physicalKey, state: 'staged' })).rejects.toThrow();
		await expect(add({ generation: next.generation, state: 'staged' })).rejects.toThrow();
		await expect(add(next)).rejects.toThrow();
		await add({ ...next, state: 'staged' });
		await expect(f.db.prepare('UPDATE attachments SET object_ref=NULL').run()).rejects.toThrow();
		await expect(f.db.prepare("UPDATE attachments SET storage_format='legacy'").run()).rejects.toThrow();
		expect(new Uint8Array(await (await f.read()).arrayBuffer())).toEqual(f.plaintext);
	}));

	it('never tries a different kid, a reused key domain, or a malformed key registry', () => withObject(async f => {
		const [other, current] = f.registry;
		for (const value of [undefined, '{', 'null', '{}', '[]', JSON.stringify([other]),
			JSON.stringify([current, current]), JSON.stringify([current, { ...other, kekB64: current.kekB64 }]),
			JSON.stringify([{ ...current, kekB64: b64(randomBytes(31)) }]),
			JSON.stringify([{ ...current, kekB64: other.kekB64 }, { ...other, kekB64: current.kekB64 }])]) {
			f.c.env.attachment_keyring = value;
			expect(await f.read()).toBeNull();
		}
		f.c.env.attachment_keyring = JSON.stringify(f.registry);
		f.c.env.email_enc_key = current.kekB64;
		expect(await f.read()).toBeNull();
		expect(f.get).not.toHaveBeenCalled();
		expect(f.legacy).not.toHaveBeenCalled();
		for (const call of f.warning.mock.calls) expect(call).toEqual(['attachment_read_failed', { reason: 'envelope' }]);
	}));

	it('refuses missing, ambiguous, stale or inconsistent mappings without even probing the logical key', () => withObject(async f => {
		for (const [column, invalid] of [['format', 'future'], ['state', 'pending_cleanup'], ['user_id', f.userId + 1],
			['account_id', f.accountId + 1], ['physical_key', `attachment-objects/v1/../${uuid()}`],
			['stored_bytes', f.ciphertext.length + 1], ['kid', uuid()], ['wrapped_dek', b64(randomBytes(39))], ['iv', b64(randomBytes(13))]]) {
			const { original } = await f.db.prepare(`SELECT ${column} AS original FROM attachment_object`).first();
			const update = value => f.db.prepare(`UPDATE attachment_object SET ${column}=?`).bind(value).run();
			await update(invalid);
			expect(await f.read()).toBeNull();
			await update(original);
		}
		await f.db.prepare('INSERT INTO attachments(user_id,email_id,account_id,key) VALUES(?,?,?,?)')
			.bind(f.userId, randomId(), f.accountId, f.key).run();
		expect(await f.read()).toBeNull();
		await f.db.prepare("DELETE FROM attachments WHERE storage_format='legacy'").run();
		await f.db.prepare("UPDATE attachments SET storage_format='future'").run();
		expect(await f.read()).toBeNull();
		await f.db.prepare("UPDATE attachments SET storage_format='aead_v1'").run();
		await f.db.prepare('DELETE FROM attachment_object').run();
		expect(await f.read()).toBeNull();
		await f.db.prepare('DELETE FROM attachments').run();
		expect(await f.read()).toBeNull();
		await f.db.prepare('DROP TABLE attachments').run();
		expect(await f.read()).toBeNull();
		expect(f.get).not.toHaveBeenCalled();
		expect(f.legacy).not.toHaveBeenCalled();
	}));

	it('authenticates the generation, ref, user and mailbox but not the email id or path', () => withObject(async f => {
		const move = async (column, value) => {
			const tables = column === 'account_id' ? ['attachments', 'attachment_object', 'account', 'email'] : ['attachments', 'attachment_object'];
			await f.db.batch(tables.map(table => f.db.prepare(`UPDATE ${table} SET ${column}=?`).bind(value)));
		};
		await f.db.prepare('UPDATE attachment_object SET generation=generation+1').run();
		expect(await f.read()).toBeNull();
		await f.db.prepare('UPDATE attachment_object SET generation=generation-1').run();
		await move('object_ref', uuid());
		expect(await f.read()).toBeNull();
		await move('object_ref', f.object.objectRef);
		await move('account_id', f.accountId + 1);
		expect(await f.read()).toBeNull();
		await move('account_id', f.accountId);
		await f.db.batch(['attachments', 'attachment_object', 'account', 'email'].map(table => f.db.prepare(`UPDATE ${table} SET user_id=user_id+1`)));
		await f.users.prepare('UPDATE user SET user_id=user_id+1').run();
		const newOwner = new URL(await buildSignedObjectUrl(f.c, f.key, { userId: f.userId + 1 }), f.url);
		expect(await readObjectForRequest(f.c, f.key, newOwner)).toBeNull();
		for (const call of f.warning.mock.calls) expect(call).toEqual(['attachment_read_failed', { reason: 'authentication' }]);
		expect(f.get).toHaveBeenCalledTimes(4);
		await f.db.batch(['attachments', 'attachment_object', 'account', 'email'].map(table => f.db.prepare(`UPDATE ${table} SET user_id=user_id-1`)));
		await f.users.prepare('UPDATE user SET user_id=user_id-1').run();
		await f.db.batch([f.db.prepare('UPDATE email SET email_id=email_id+1'), f.db.prepare('UPDATE attachments SET email_id=email_id+1'),
			f.db.prepare('UPDATE attachment_object SET physical_key=?').bind(`attachment-objects/v1/${uuid()}`)]);
		f.get.mockResolvedValueOnce(new Response(f.ciphertext).body);
		expect(new Uint8Array(await (await f.read()).arrayBuffer())).toEqual(f.plaintext);
		expect(f.legacy).not.toHaveBeenCalled();
	}));

	it('never releases data after a failed GET, truncation, oversized stream or tag failure', () => withObject(async f => {
		const modified = f.ciphertext.slice();
		modified[modified.length - 1] ^= 1;
		f.get.mockRejectedValueOnce(new Error(f.physicalKey));
		expect(await f.read()).toBeNull();
		for (const bytes of [null, modified, modified.slice(0, -1), new Uint8Array(modified.length + 1)]) {
			f.get.mockResolvedValueOnce(new Response(bytes).body);
			expect(await f.read()).toBeNull();
		}
		expect(f.warning.mock.calls.map(([, meta]) => meta)).toEqual(['storage', 'storage', 'authentication', 'storage', 'storage'].map(reason => ({ reason })));
		expect(f.legacy).not.toHaveBeenCalled();
		expect(new Uint8Array(await (await f.read()).arrayBuffer())).toEqual(f.plaintext);
	}));

	it.each(['KV', 'R2', 'S3', 'USER_S3'])('pins the %s backend, including zero bytes, with no fallback', backend => withObject(async f => {
		const r2 = vi.fn(async () => ({ body: new Response(f.ciphertext).body }));
		const s3 = vi.spyOn(s3Service, 'getObj').mockImplementation(async () => new Response(f.ciphertext));
		const resolve = vi.spyOn(r2Service, 'resolveStorage').mockResolvedValue({ type: backend, config: {} });
		f.c.env.r2 = { get: r2 };
		const response = await f.read();
		expect((await response.arrayBuffer()).byteLength).toBe(0);
		expect(r2).toHaveBeenCalledTimes(backend === 'R2' ? 1 : 0);
		expect(f.get).toHaveBeenCalledTimes(backend === 'KV' ? 1 : 0);
		if (backend.endsWith('S3')) {
			expect(s3).toHaveBeenCalledWith(f.c, f.physicalKey, {});
			resolve.mockResolvedValue({ type: 'KV' });
		} else {
			expect(resolve).not.toHaveBeenCalled();
			delete f.c.env.r2;
			f.get.mockResolvedValueOnce(null);
		}
		expect(await f.read()).toBeNull();
		expect(s3).toHaveBeenCalledTimes(backend.endsWith('S3') ? 1 : 0);
		expect(f.legacy).not.toHaveBeenCalled();
	}, { backend, size: 0 }));

	it.each([['KV', MAX_PROTECTED_ATTACHMENT_BYTES], ['R2', 0], ['R2', MAX_PROTECTED_ATTACHMENT_BYTES]])(
		'reads an isolated %s object of %i bytes and verifies cleanup', (backend, size) => withObject(async f => {
			const bucket = env.ATTACHMENT_TEST_R2;
			try {
				if (backend === 'R2') {
					f.c.env.r2 = bucket;
					await bucket.put(f.physicalKey, f.ciphertext, { httpMetadata: { contentType: 'application/octet-stream' } });
					const metadata = await bucket.head(f.physicalKey);
					expect(metadata.size).toBe(size + 16);
					expect(metadata.httpMetadata.contentDisposition).toBeUndefined();
					expect(metadata.customMetadata).toEqual({});
				}
				const response = await f.read();
				expect(response.status).toBe(200);
				const digest = bytes => crypto.subtle.digest('SHA-256', bytes);
				expect(await digest(await response.arrayBuffer())).toEqual(await digest(f.plaintext));
				expect(f.legacy).not.toHaveBeenCalled();
			} finally {
				if (backend === 'R2') {
					await bucket.delete(f.physicalKey);
					expect(await bucket.head(f.physicalKey)).toBeNull();
				}
			}
		}, { backend, size })
	);

	it('enforces the provisional single-reader limit and the authenticated plaintext ceiling', () => withObject(async f => {
		let release, started;
		const wait = new Promise(resolve => { release = resolve; });
		const loading = new Promise(resolve => { started = resolve; });
		f.get.mockImplementationOnce(async () => { started(); await wait; return new Response(f.ciphertext).body; });
		const first = f.read();
		try {
			await loading;
			expect(await f.read()).toBeNull();
		} finally { release(); }
		const sha256 = bytes => crypto.subtle.digest('SHA-256', bytes);
		expect(await sha256(await (await first).arrayBuffer())).toEqual(await sha256(f.plaintext));
		await f.db.batch([f.db.prepare('UPDATE attachments SET size=size+1'),
			f.db.prepare('UPDATE attachment_object SET plain_bytes=plain_bytes+1, stored_bytes=stored_bytes+1')]);
		expect(await f.read()).toBeNull();
		expect(f.get).toHaveBeenCalledTimes(1);
		expect(f.legacy).not.toHaveBeenCalled();
	}, { size: MAX_PROTECTED_ATTACHMENT_BYTES }));
});
