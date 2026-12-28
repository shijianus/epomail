import r2Service from './r2-service';
import { normalizeObjectKey } from '../utils/object-key-utils';
import { verifyObjectAccess } from '../utils/object-token';
import { getUserDb } from '../utils/db-accessor.js';

/**
 * Single read path for every worker-hosted object URL (`/oss/*`,
 * `/api/oss/*` and the legacy `/attachments/*` alias).
 *
 * The same verification rules must apply on all of them: the key allowlist is
 * enforced first, then `attachments/*` additionally requires a capability
 * signature bound to the key, expiry and owning user. `static/*` stays public
 * by policy. Returns null when the object must not be served, so callers can
 * respond with a uniform 404 that does not disclose whether the key exists.
 */
export async function readObjectForRequest(c, key, url) {
	const safeKey = normalizeObjectKey(key);
	if (!safeKey) return null;

	let ownerUserId = null;
	if (safeKey.startsWith('attachments/')) {
		const access = await verifyObjectAccess(c, safeKey, url);
		if (!access) return null;
		ownerUserId = access.userId || null;
		// A capability signed before a ban/deletion must not outlive the account
		// state. This is the authoritative D1 check; KV token caches are not.
		if (ownerUserId) {
			try {
				const owner = await getUserDb(c).prepare(
					'SELECT status, is_del FROM user WHERE user_id = ? LIMIT 1'
				).bind(ownerUserId).first();
				if (!owner || owner.status !== 0 || owner.is_del !== 0) return null;
			} catch {
				return null;
			}
		}
	}

	// The response service must resolve a format and current attachment row
	// before any storage lookup; a missing row is never a legacy fallback.
	return r2Service.toObjResponse(c, safeKey, ownerUserId);
}

export default { readObjectForRequest };
