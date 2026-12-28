import s3Service from './s3-service';
import settingService from './setting-service';
import kvObjService from './kv-obj-service';
import { getUserDb } from '../utils/db-accessor';
import { detectProvider } from '../utils/s3-signer';
import { normalizeObjectKey } from '../utils/object-key-utils.js';
import { buildSignedObjectUrl } from '../utils/object-token.js';
import { safeObjectHeaders } from '../utils/object-response.js';
import safeLogger from '../utils/safe-logger.js';
import { decryptByoStorageConfig } from '../utils/storage-credential-crypto.js';
import byoStorageMigrationService from './byo-storage-migration-service.js';
import { readAttachment } from './attachment-protection-service.js';

async function getLegacyObject(c, safeKey, userId) {
	const resolved = await r2Service.resolveStorage(c, userId);
	if (resolved.type === 'KV') return kvObjService.getObj(c, safeKey);
	if (resolved.type === 'R2') return c.env.r2.get(safeKey);
	if (resolved.type === 'S3' || resolved.type === 'USER_S3') return s3Service.getObj(c, safeKey, resolved.config);
}

// Called only with a validated private locator, never with a URL parameter.
async function openProtectedStream(c, backend, physicalKey, userId) {
	if (backend === 'KV') return c.env.kv.get(physicalKey, { type: 'stream' });
	if (backend === 'R2') return (await c.env.r2.get(physicalKey))?.body;
	if (backend === 'S3' || backend === 'USER_S3') {
		// Strict owner lookup also suppresses lazy BYO credential rewrites.
		const resolved = await r2Service.resolveStorage(c, userId, { forDeletion: true });
		if (resolved.type !== backend) throw new Error();
		return (await s3Service.getObj(c, physicalKey, resolved.config)).body;
	}
	throw new Error();
}

function requireInboundRawObjectKey(key) {
	if (typeof key !== 'string' || key !== key.trim() || !/^(?:attachments\/mail-raw-|mail-raw\/inbound\/)[a-f0-9]{64}\.enc$/.test(key)) {
		throw new Error('Invalid inbound raw MIME object key');
	}
	return key;
}

const r2Service = {

	/**
	 * Resolve storage engine and config based on user BYO settings and system defaults
	 */
	async resolveStorage(c, userId = null, { forDeletion = false, forWrite = false } = {}) {
		// 1. Check User-Level BYO Storage
		if (userId) {
			try {
				const userDb = getUserDb(c);
				const setting = forDeletion ? {} : await settingService.query(c);
				// Disabling BYO must stop new writes but must never make existing
				// objects unreadable. Reads/deletes keep resolving the historical
				// user locator; only new writes fall back to system storage.
				const allowUserByo = forDeletion || !forWrite || setting.userByoStorage !== 0;

				if (allowUserByo) {
					const userRow = await userDb.prepare(`
						SELECT byo_storage_enabled, byo_storage_config 
						FROM user 
						WHERE user_id = ?
					`).bind(userId).first();

					if (forDeletion && !userRow) throw new Error('Original object storage owner is unavailable');
					if (userRow && Number(userRow.byo_storage_enabled) === 1) {
						const decrypted = await decryptByoStorageConfig(userRow.byo_storage_config, c.env, userId);
						if (decrypted.ok && decrypted.state !== 'empty' && decrypted.config.bucket && decrypted.config.endpoint && decrypted.config.s3AccessKey && decrypted.config.s3SecretKey) {
							// Lazy re-encrypt plaintext or older key-domain configs on non-deletion traffic
							if (!forDeletion && decrypted.needsMigration) {
								await byoStorageMigrationService.lazyMigrateRow(c, {
									user_id: userId,
									byo_storage_config: userRow.byo_storage_config
								}).catch(() => {});
							}
							return {
								type: 'USER_S3',
								config: decrypted.config
							};
						}
						throw new Error('Original BYO storage configuration is unavailable');
					}
				}
			} catch (err) {
				throw err;
			}
		}

		// 2. Check System-Level S3 / Backblaze B2 Storage
		// Object reads must still work on a fresh/partially initialized D1:
		// a missing setting table should fall back to KV rather than 500.
		let setting = {};
		try {
			setting = await settingService.query(c);
		} catch (error) {
			if (forDeletion) throw error;
			setting = {};
		}
		const { bucket, endpoint, s3AccessKey, s3SecretKey, region, forcePathStyle, customDomain } = setting;

		if (!!(bucket && endpoint && s3AccessKey && s3SecretKey)) {
			return {
				type: 'S3',
				config: {
					bucket,
					endpoint,
					s3AccessKey,
					s3SecretKey,
					region: region || 'auto',
					forcePathStyle,
					customDomain
				}
			};
		}

		// 3. Check Cloudflare R2 Binding
		if (c.env.r2) {
			return {
				type: 'R2',
				config: null
			};
		}

		// 4. Fallback to Cloudflare KV
		return {
			type: 'KV',
			config: null
		};
	},

	async storageType(c, userId = null) {
		const resolved = await this.resolveStorage(c, userId);
		if (resolved.type === 'S3' || resolved.type === 'USER_S3') {
			const provider = detectProvider(resolved.config?.endpoint);
			return `${provider} (S3)`;
		}
		if (resolved.type === 'R2') return 'Cloudflare R2';
		return 'Cloudflare KV / D1';
	},

	async putObj(c, key, content, metadata = {}, userId = null) {
		const safeKey = normalizeObjectKey(key);
		if (!safeKey) {
			throw new Error('Invalid storage object key');
		}
		const resolved = await this.resolveStorage(c, userId, { forWrite: true });

		if (resolved.type === 'KV') {
			await kvObjService.putObj(c, safeKey, content, metadata);
		} else if (resolved.type === 'R2') {
			await c.env.r2.put(safeKey, content, {
				httpMetadata: { ...metadata }
			});
		} else if (resolved.type === 'S3' || resolved.type === 'USER_S3') {
			await s3Service.putObj(c, safeKey, content, metadata, resolved.config);
		}
	},

	async getObj(c, key, userId = null) {
		const safeKey = normalizeObjectKey(key);
		if (!safeKey) {
			return null;
		}
		// Legacy copy/send callers must not turn protected input into a new plain object.
		if (safeKey.startsWith('attachments/')) await readAttachment(c, safeKey, userId);
		return getLegacyObject(c, safeKey, userId);
	},

	// Recovery objects are internal and must never enter the public OSS key policy.
	async putInboundRawObj(c, key, content, metadata = {}, userId = null) {
		const safeKey = requireInboundRawObjectKey(key);
		const resolved = await this.resolveStorage(c, userId);
		if (resolved.type === 'KV') {
			await c.env.kv.put(safeKey, content, { metadata });
		} else if (resolved.type === 'R2') {
			await c.env.r2.put(safeKey, content, { httpMetadata: { ...metadata } });
		} else if (resolved.type === 'S3' || resolved.type === 'USER_S3') {
			await s3Service.putObj(c, safeKey, content, metadata, resolved.config);
		}
	},

	async getInboundRawObj(c, key, userId = null) {
		const safeKey = requireInboundRawObjectKey(key);
		const resolved = await this.resolveStorage(c, userId);
		if (resolved.type === 'KV') {
			const value = await c.env.kv.get(safeKey, { type: 'arrayBuffer' });
			return value === null ? null : new Response(value);
		} else if (resolved.type === 'R2') {
			return await c.env.r2.get(safeKey);
		} else if (resolved.type === 'S3' || resolved.type === 'USER_S3') {
			return await s3Service.getObj(c, safeKey, resolved.config);
		}
	},

	async deleteInboundRawObj(c, key, userId = null) {
		const safeKey = requireInboundRawObjectKey(key);
		const resolved = await this.resolveStorage(c, userId, { forDeletion: true });
		if (resolved.type === 'KV') {
			await c.env.kv.delete(safeKey);
		} else if (resolved.type === 'R2') {
			await c.env.r2.delete(safeKey);
		} else if (resolved.type === 'S3' || resolved.type === 'USER_S3') {
			await s3Service.deleteObj(c, safeKey, resolved.config);
		}
	},

	async toObjResponse(c, key, userId = null, filename = null) {
		const safeKey = normalizeObjectKey(key);
		if (!safeKey) return null;
		if (safeKey.startsWith('attachments/')) {
			const read = await readAttachment(c, safeKey, userId,
				(backend, physicalKey) => openProtectedStream(c, backend, physicalKey, userId)).catch(() => null);
			if (!read) return null;
			if (read.response) return read.response;
			filename ||= read.filename;
		}
		const obj = await getLegacyObject(c, safeKey, userId);
		if (!obj) {
			return null;
		}

		// R2 returns an object with httpMetadata, KV/S3 return a Response. In
		// both cases the stored Content-Type is untrusted and must not be echoed
		// as-is. Cache policy is keyed off the namespace, not stored metadata.
		const isPublic = safeKey.startsWith('static/');
		if (obj instanceof Response) {
			return new Response(obj.body, {
				headers: safeObjectHeaders({
					contentType: obj.headers.get('Content-Type'),
					contentDisposition: obj.headers.get('Content-Disposition'),
					cacheControl: obj.headers.get('Cache-Control'),
					isPublic,
					filename
				})
			});
		}

		return new Response(obj.body, {
			headers: safeObjectHeaders({
				contentType: obj.httpMetadata?.contentType,
				contentDisposition: obj.httpMetadata?.contentDisposition,
				cacheControl: obj.httpMetadata?.cacheControl,
				isPublic,
				filename
			})
		});
	},

	async getDownloadUrl(c, key, filename = null, userId = null) {
		const safeKey = normalizeObjectKey(key);
		if (!safeKey) {
			return null;
		}
		// User-supplied attachments must always pass through the Worker's
		// Content-Type/Disposition sanitizer. A direct S3/B2 presigned URL would
		// serve the stored text/html + inline metadata unmodified. The worker URL
		// carries a short-lived capability signature; the bare key is never a
		// bearer credential.
		if (safeKey.startsWith('attachments/')) {
			return await buildSignedObjectUrl(c, safeKey, { userId, ttlSeconds: 300 });
		}

		const resolved = await this.resolveStorage(c, userId);
		if (resolved.type === 'S3' || resolved.type === 'USER_S3') {
			try {
				const directUrl = await s3Service.getPresignedDownloadUrl(c, safeKey, resolved.config, filename, 3600);
				if (directUrl) return directUrl;
			} catch (e) {
				safeLogger.warn('r2_presigned_download_url_failed', { error: e });
			}
		}

		// Fallback to Worker-proxied stream endpoint
		return `/oss/${safeKey}`;
	},

	async delete(c, keyOrKeys, userId = null) {
		const list = Array.isArray(keyOrKeys) ? keyOrKeys : [keyOrKeys];
		const keys = [...new Set(list.map(normalizeObjectKey).filter(Boolean))];
		if (keys.length === 0) return;

		const resolved = await this.resolveStorage(c, userId, { forDeletion: true });

		// Every backend accepts a batch; the callers rely on this to delete the
		// object behind an attachment row. Passing an array to the old
		// single-key path silently deleted nothing.
		if (resolved.type === 'KV') {
			await kvObjService.deleteObj(c, keys);
		} else if (resolved.type === 'R2') {
			for (let i = 0; i < keys.length; i += 1000) {
				await c.env.r2.delete(keys.slice(i, i + 1000));
			}
		} else if (resolved.type === 'S3' || resolved.type === 'USER_S3') {
			for (let i = 0; i < keys.length; i += 1000) {
				await s3Service.deleteObj(c, keys.slice(i, i + 1000), resolved.config);
			}
		}
	},

	/**
	 * Enumerate stored objects under a prefix. Used by the read-only orphan
	 * scan; callers must cap the result (KV/R2/S3 are all paginated).
	 */
	async listObjects(c, prefix = 'attachments/', { limit = 5000 } = {}) {
		const cap = Math.max(1, Math.min(Number(limit) || 5000, 10000));
		const resolved = await this.resolveStorage(c);
		const objects = [];
		let truncated = false;

		if (resolved.type === 'KV') {
			if (!c.env?.kv) return { objects, truncated, backend: 'KV' };
			let cursor;
			while (objects.length < cap) {
				const page = await c.env.kv.list({
					prefix,
					limit: Math.min(1000, cap - objects.length),
					cursor
				});
				for (const key of page.keys || []) {
					objects.push({ key: key.name, lastModified: null, size: key.metadata?.size ?? null });
				}
				if (page.list_complete) break;
				cursor = page.cursor;
				if (!cursor) break;
			}
			truncated = objects.length >= cap;
			return { objects, truncated, backend: 'KV' };
		}

		if (resolved.type === 'R2') {
			let cursor;
			while (objects.length < cap) {
				const page = await c.env.r2.list({
					prefix,
					limit: Math.min(1000, cap - objects.length),
					cursor
				});
				for (const obj of page.objects || []) {
					objects.push({ key: obj.key, lastModified: obj.uploaded || null, size: obj.size ?? null });
				}
				cursor = page.truncated ? page.cursor : null;
				if (!cursor) break;
			}
			truncated = objects.length >= cap;
			return { objects, truncated, backend: 'R2' };
		}

		if (resolved.type === 'S3' || resolved.type === 'USER_S3') {
			const listed = await s3Service.listObjKeys(c, prefix, resolved.config, cap);
			return { objects: listed.objects, truncated: listed.truncated, backend: resolved.type };
		}

		return { objects, truncated, backend: resolved.type };
	}

};

export default r2Service;
