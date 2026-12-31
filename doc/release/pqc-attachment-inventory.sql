-- A1: run only on an approved, isolated MAIL_DB snapshot after v3_33DB.
-- Reference bytes and generation bytes are different accounting units. Never add them.
-- shared_items counts repeated object references, or possible sharing by plain legacy key.
-- mapped checks metadata only; it does not establish readability.
-- Missing uniqueness indexes on a partial snapshot must not multiply reference bytes.
WITH legacy_keys AS (
    SELECT key FROM attachments WHERE storage_format = 'legacy' AND object_ref IS NULL
    GROUP BY key HAVING COUNT(*) > 1
), ambiguous_keys AS (
    -- The reader looks up (user_id, key), not account, message or object_ref.
    -- Review every member, but count the group once in its first protected row's bucket.
    SELECT user_id, key, MIN(CASE WHEN storage_format = 'aead_v1' THEN rowid END) AS first_protected
    FROM attachments GROUP BY user_id, key
    HAVING COUNT(*) > 1 AND first_protected IS NOT NULL
), object_refs AS (
    SELECT object_ref, COUNT(*) AS n FROM attachments
    WHERE object_ref IS NOT NULL GROUP BY object_ref
), active_refs AS (
    SELECT object_ref, COUNT(*) AS n FROM attachment_object
    WHERE state = 'active' GROUP BY object_ref
), inventory AS (
    SELECT 'reference' AS kind,
           CASE WHEN a.storage_format IN ('legacy','aead_v1') THEN a.storage_format ELSE 'unknown' END AS format,
           CASE WHEN a.storage_format = 'aead_v1' AND o.backend IN ('KV','R2','S3','USER_S3')
                THEN o.backend ELSE 'unresolved' END AS backend,
           CASE WHEN a.user_id = 0 THEN 'unowned'
                WHEN a.user_id > 0 AND a.account_id > 0 AND m.email_id IS NOT NULL AND b.account_id IS NOT NULL
                THEN 'matched' ELSE 'mismatch' END AS ownership,
           CASE WHEN d.first_protected IS NOT NULL THEN 'review'
                WHEN a.storage_format = 'legacy' AND a.object_ref IS NULL THEN 'legacy'
                WHEN a.storage_format = 'aead_v1' AND o.format = a.storage_format
                 AND a.user_id > 0 AND a.account_id > 0 AND m.email_id IS NOT NULL AND b.account_id IS NOT NULL
                 AND o.user_id = a.user_id AND o.account_id = a.account_id
                 AND o.backend IN ('KV','R2','S3','USER_S3') AND typeof(a.size) = 'integer' AND a.size >= 0
                 AND o.plain_bytes = a.size AND o.stored_bytes = a.size + 16 THEN 'mapped'
                ELSE 'review' END AS status,
           a.size AS plain_size, NULL AS stored_size,
           CASE WHEN k.key IS NOT NULL OR r.n > 1 THEN 1 ELSE 0 END AS shared, NULL AS kid,
           CASE WHEN a.rowid = d.first_protected THEN 1 ELSE 0 END AS ambiguous
    FROM attachments a
    LEFT JOIN legacy_keys k ON k.key = a.key AND a.storage_format = 'legacy' AND a.object_ref IS NULL
    LEFT JOIN ambiguous_keys d ON d.user_id = a.user_id AND d.key = a.key
    LEFT JOIN object_refs r ON r.object_ref = a.object_ref
    LEFT JOIN active_refs v ON v.object_ref = a.object_ref
    LEFT JOIN attachment_object o ON v.n = 1 AND o.object_ref = v.object_ref AND o.state = 'active'
    LEFT JOIN email m ON m.email_id = a.email_id AND m.user_id = a.user_id AND m.account_id = a.account_id
    LEFT JOIN account b ON b.account_id = a.account_id AND b.user_id = a.user_id AND b.is_del = 0 AND b.status = 0
    UNION ALL
    SELECT 'generation', CASE WHEN o.format = 'aead_v1' THEN o.format ELSE 'unknown' END,
           CASE WHEN o.backend IN ('KV','R2','S3','USER_S3') THEN o.backend ELSE 'unresolved' END,
           CASE WHEN r.n IS NULL THEN 'unreferenced' ELSE 'referenced' END,
           CASE WHEN o.state IN ('active','staged','superseded','pending_cleanup') THEN o.state ELSE 'review' END,
           o.plain_bytes, o.stored_bytes, CASE WHEN r.n > 1 THEN 1 ELSE 0 END, o.kid, 0
    FROM attachment_object o LEFT JOIN object_refs r ON r.object_ref = o.object_ref
)
SELECT kind, format, backend, ownership, status, COUNT(*) AS items,
       SUM(CASE WHEN typeof(plain_size) = 'integer' AND plain_size >= 0 THEN plain_size ELSE 0 END) AS known_plain_bytes,
       SUM(CASE WHEN typeof(plain_size) <> 'integer' OR plain_size < 0 THEN 1 ELSE 0 END) AS unknown_sizes,
       SUM(CASE WHEN typeof(plain_size) = 'integer' AND plain_size > 1048576 THEN 1 ELSE 0 END) AS over_local_limit,
       SUM(stored_size) AS stored_bytes, SUM(shared) AS shared_items, COUNT(DISTINCT kid) AS key_versions,
       SUM(ambiguous) AS ambiguous_groups
FROM inventory
GROUP BY kind, format, backend, ownership, status
ORDER BY kind, format, backend, ownership, status;
