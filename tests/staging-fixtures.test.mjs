import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { stagingFixtureMailIds } from '../scripts/lib/staging-fixtures.mjs';

test('remote fixture cleanup locates sender and receipt-owned recipient copies without touching another operation', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE email(email_id INTEGER PRIMARY KEY,outbound_task_id TEXT);
      CREATE TABLE mail_outbound_task(task_id TEXT PRIMARY KEY,idempotency_key TEXT);
      CREATE TABLE mail_local_delivery(task_id TEXT,email_id INTEGER);
      INSERT INTO mail_outbound_task VALUES ('synthetic-a','test-a'),('synthetic-b','test-b');
      INSERT INTO email VALUES (1,'synthetic-a'),(2,NULL),(3,'synthetic-b'),(4,NULL);
      INSERT INTO mail_local_delivery VALUES ('synthetic-a',2),('synthetic-a',NULL),('synthetic-b',4);`);
    const ids = key => db.prepare(stagingFixtureMailIds).all(key).map(row => row.email_id).sort();
    assert.deepEqual(ids('test-a'), [1, 2]);
    assert.deepEqual(ids('test-b'), [3, 4]);
    assert.deepEqual(ids('not-a-test-operation'), []);
    db.exec('DELETE FROM email WHERE email_id=1');
    // Even after a first failed cleanup removed the sender, the durable
    // receipt still identifies the surviving attachment-bearing recipient.
    assert.deepEqual(ids('test-a'), [2]);
    db.prepare(`DELETE FROM email WHERE email_id IN (${stagingFixtureMailIds})`).run('test-a');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM email').get().count, 2);
    assert.deepEqual(ids('test-b'), [3, 4]);
  } finally { db.close(); }
});
