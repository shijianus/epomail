// Bind exactly one fresh idempotency key. A recipient copy has its own email
// row and is associated through the durable receipt, not outbound_task_id.
export const stagingFixtureMailIds = `SELECT email_id FROM email WHERE outbound_task_id IN
  (SELECT task_id FROM mail_outbound_task WHERE idempotency_key = ?1)
  UNION SELECT email_id FROM mail_local_delivery WHERE task_id IN
  (SELECT task_id FROM mail_outbound_task WHERE idempotency_key = ?1) AND email_id IS NOT NULL`;
