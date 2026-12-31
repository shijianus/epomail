import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const sql = readFileSync(new URL('../doc/release/pqc-attachment-inventory.sql', import.meta.url), 'utf8');

function isolated(run) {
	const db = new DatabaseSync(':memory:');
	try {
		db.exec(`
			CREATE TABLE attachments(key TEXT, user_id INTEGER, account_id INTEGER, email_id INTEGER,
				storage_format TEXT, object_ref TEXT, size INTEGER);
			CREATE TABLE email(email_id INTEGER PRIMARY KEY, user_id INTEGER, account_id INTEGER);
			CREATE TABLE account(account_id INTEGER PRIMARY KEY, user_id INTEGER, is_del INTEGER, status INTEGER);
			CREATE TABLE attachment_object(object_ref TEXT, user_id INTEGER, account_id INTEGER, format TEXT,
				backend TEXT, plain_bytes INTEGER, stored_bytes INTEGER, state TEXT, kid TEXT);
			INSERT INTO account VALUES (2, 1, 0, 0);
			INSERT INTO email VALUES (3, 1, 2), (4, 1, 2);
		`);
		const inventory = () => {
			db.exec('PRAGMA query_only = ON');
			const rows = db.prepare(sql).all();
			assert.equal(JSON.stringify(rows).includes(marker), false, 'never print raw keys, versions, or unknown database strings');
			return rows;
		};
		const marker = randomUUID();
		run(db, marker, inventory);
	} finally {
		db.close();
	}
}

test('A1 inventory separates billable references from physical generations and never infers a legacy backend', () => {
	isolated((db, marker, inventory) => {
		const add = db.prepare('INSERT INTO attachments VALUES(?,1,2,?,?,?,?)');
		for (const email of [3, 4]) {
			add.run(marker, email, 'legacy', null, 1048577);
			add.run(randomUUID(), email, 'aead_v1', marker, 42);
		}
		const object = db.prepare("INSERT INTO attachment_object VALUES(?,1,2,'aead_v1',?,42,58,?,?)");
		object.run(marker, 'R2', 'active', marker);
		object.run(marker, 'KV', 'superseded', randomUUID());
		object.run(randomUUID(), 'S3', 'staged', marker);
		object.run(randomUUID(), 'USER_S3', 'pending_cleanup', marker);
		const rows = inventory();
		assert.equal(rows.length, 6);
		const byStatus = Object.fromEntries(rows.map(row => [row.status, row]));
		assert.deepEqual({ ...byStatus.legacy }, { kind: 'reference', format: 'legacy', backend: 'unresolved', ownership: 'matched',
			status: 'legacy', items: 2, known_plain_bytes: 2097154, unknown_sizes: 0, over_local_limit: 2,
			stored_bytes: null, shared_items: 2, key_versions: 0, ambiguous_groups: 0 });
		assert.ok(rows.every(row => row.ambiguous_groups === 0));
		assert.equal(byStatus.mapped.known_plain_bytes, 84);
		assert.equal(byStatus.mapped.shared_items, 2);
		assert.equal(byStatus.active.items, 1);
		assert.equal(byStatus.active.stored_bytes, 58);
		assert.equal(byStatus.active.key_versions, 1);
		assert.equal(byStatus.superseded.backend, 'KV');
		assert.equal(byStatus.staged.ownership, 'unreferenced');
		assert.equal(byStatus.pending_cleanup.backend, 'USER_S3');
	});
});

test('A1 inventory distinguishes owner-key ambiguity from two messages sharing one active generation', () => {
	for (const sameKey of [false, true]) {
		isolated((db, marker, inventory) => {
			const add = db.prepare("INSERT INTO attachments VALUES(?,1,2,?,'aead_v1',?,42)");
			add.run(marker, 3, marker);
			add.run(sameKey ? marker : `${marker}-other`, 4, marker);
			db.prepare("INSERT INTO attachment_object VALUES(?,1,2,'aead_v1','R2',42,58,'active',?)").run(marker, marker);
			const rows = inventory();
			assert.equal(rows.length, 2);
			const reference = rows.find(row => row.kind === 'reference');
			const generation = rows.find(row => row.kind === 'generation');
			assert.equal(reference.status, sameKey ? 'review' : 'mapped');
			assert.equal(reference.ambiguous_groups, sameKey ? 1 : 0);
			assert.equal(reference.items, 2);
			assert.equal(reference.known_plain_bytes, 84);
			assert.equal(reference.shared_items, 2);
			assert.equal(generation.status, 'active');
			assert.equal(generation.ambiguous_groups, 0);
			assert.equal(generation.items, 1);
			assert.equal(generation.shared_items, 1);
			assert.equal(generation.stored_bytes, 58);
		});
	}
});

test('A1 inventory counts each ambiguous owner-key once across accounts, backends and mixed formats', () => {
	isolated((db, marker, inventory) => {
		db.exec(`INSERT INTO account VALUES (5,1,0,0), (7,6,0,0);
			INSERT INTO email VALUES (8,1,5), (9,6,7), (10,6,7)`);
		const add = db.prepare("INSERT INTO attachments VALUES(?,?,?,?,'aead_v1',?,42)");
		const object = db.prepare("INSERT INTO attachment_object VALUES(?,?,?,'aead_v1',?,42,58,'active',?)");
		db.prepare("INSERT INTO attachments VALUES(?,6,7,9,'legacy',NULL,42)").run(marker);
		for (const [owner, account, email, backend] of [
			[1, 2, 3, 'KV'], [1, 2, 4, 'KV'], [1, 5, 8, 'R2'], [6, 7, 10, 'KV']
		]) {
			const ref = `${marker}-${email}`;
			add.run(marker, owner, account, email, ref);
			object.run(ref, owner, account, backend, marker);
		}
		const rows = inventory();
		const references = rows.filter(row => row.kind === 'reference');
		const generations = rows.filter(row => row.kind === 'generation');
		assert.ok(references.every(row => row.status === 'review' && row.ownership === 'matched'));
		assert.ok(rows.every(row => row.shared_items === 0));
		assert.equal(references.reduce((sum, row) => sum + row.ambiguous_groups, 0), 2);
		assert.equal(references.reduce((sum, row) => sum + row.items, 0), 5);
		assert.equal(references.reduce((sum, row) => sum + row.known_plain_bytes, 0), 210);
		assert.ok(generations.every(row => row.ambiguous_groups === 0));
		assert.equal(generations.reduce((sum, row) => sum + row.stored_bytes, 0), 232);
	});
});

test('A1 inventory keeps identical protected keys for different owners independent without extra summary rows', () => {
	isolated((db, marker, inventory) => {
		db.exec('INSERT INTO account VALUES (7,6,0,0); INSERT INTO email VALUES (8,6,7)');
		db.prepare("INSERT INTO attachments VALUES(?,1,2,4,'legacy',NULL,42)").run(`${marker}-legacy`);
		for (const [owner, account, email] of [[1, 2, 3], [6, 7, 8]]) {
			const ref = `${marker}-${owner}`;
			db.prepare("INSERT INTO attachments VALUES(?,?,?,?,'aead_v1',?,42)").run(marker, owner, account, email, ref);
			db.prepare("INSERT INTO attachment_object VALUES(?,?,?,'aead_v1','KV',42,58,'active',?)").run(ref, owner, account, marker);
		}
		const rows = inventory();
		assert.equal(rows.length, 3);
		assert.ok(rows.every(row => row.ambiguous_groups === 0 && row.shared_items === 0));
		assert.equal(rows.find(row => row.status === 'legacy').items, 1);
		assert.equal(rows.find(row => row.status === 'mapped').items, 2);
		assert.equal(rows.find(row => row.status === 'active').stored_bytes, 116);
	});
});

test('A1 inventory counts a reference only once even if a partial snapshot has two active generations', () => {
	isolated((db, marker, inventory) => {
		db.prepare("INSERT INTO attachments VALUES(?,1,2,3,'aead_v1',?,42)").run(randomUUID(), marker);
		const add = db.prepare("INSERT INTO attachment_object VALUES(?,1,2,'aead_v1',?,42,58,'active',?)");
		for (const backend of ['KV', 'R2']) add.run(marker, backend, marker);
		const rows = inventory();
		const references = rows.filter(row => row.kind === 'reference');
		assert.equal(references.length, 1);
		assert.equal(references[0].items, 1);
		assert.equal(references[0].known_plain_bytes, 42);
		assert.equal(references[0].status, 'review');
		assert.equal(references[0].backend, 'unresolved');
		assert.equal(rows.filter(row => row.kind === 'generation').reduce((sum, row) => sum + row.stored_bytes, 0), 116);
	});
});

test('A1 inventory does not label disabled accounts, missing messages or unrecognized backends as mapped', () => {
	isolated((db, marker, inventory) => {
		db.exec('INSERT INTO account VALUES (9,1,0,1); INSERT INTO email VALUES (5,1,9)');
		for (const [account, email, backend] of [[9, 5, 'KV'], [2, 8, 'R2'], [2, 3, marker]]) {
			const ref = randomUUID();
			db.prepare("INSERT INTO attachments VALUES(?,1,?,?,'aead_v1',?,0)").run(randomUUID(), account, email, ref);
			db.prepare("INSERT INTO attachment_object VALUES(?,1,?,'aead_v1',?,0,16,'active',?)").run(ref, account, backend, marker);
		}
		const references = inventory().filter(row => row.kind === 'reference');
		assert.equal(references.length, 3);
		assert.ok(references.every(row => row.status === 'review'));
		assert.equal(references.filter(row => row.ownership === 'mismatch').length, 2);
	});
});

test('A1 inventory keeps missing mappings, inconsistent ownership, unknown formats and invalid sizes visible', () => {
	isolated((db, marker, inventory) => {
		const add = db.prepare('INSERT INTO attachments VALUES(?,?,?,?,?,?,?)');
		add.run(randomUUID(), 0, 0, 0, 'legacy', null, null);
		add.run(randomUUID(), 1, 2, 3, 'aead_v1', randomUUID(), 0);
		add.run(randomUUID(), 1, 8, 3, marker, marker, -5);
		add.run(randomUUID(), 1, 2, 4, 'aead_v1', marker, 5);
		db.prepare("INSERT INTO attachment_object VALUES(?,1,7,'aead_v1',?,5,21,'active',?)").run(marker, marker, marker);
		const rows = inventory();
		assert.equal(rows.find(r => r.ownership === 'unowned').unknown_sizes, 1);
		assert.equal(rows.find(r => r.ownership === 'mismatch').format, 'unknown');
		assert.equal(rows.find(r => r.ownership === 'mismatch').known_plain_bytes, 0);
		assert.equal(rows.find(r => r.status === 'review' && r.ownership === 'matched').items, 2);
		assert.ok(rows.every(r => r.backend === 'unresolved' && r.status !== 'mapped'));
	});
});
