import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import KvConst from '../src/const/kv-const.js';
import { dbInit } from '../src/init/init.js';

const defaults = {
	register: 0, receive: 0, add_email: 0, many_email: 0, title: 'EpoCanvas Mail',
	auto_refresh: 0, register_verify: 1, add_email_verify: 1
};
const custom = {
	register: 1, receive: 0, add_email: 1, many_email: 1, title: 'Legacy Instance',
	auto_refresh: 17, register_verify: 0, add_email_verify: 1
};

async function createLegacySetting(db, refresh) {
	await db.prepare(`CREATE TABLE setting (
		register INTEGER NOT NULL, receive INTEGER NOT NULL, add_email INTEGER NOT NULL,
		many_email INTEGER NOT NULL, title TEXT NOT NULL, auto_refresh_time INTEGER NOT NULL,
		register_verify INTEGER NOT NULL, add_email_verify INTEGER NOT NULL
	)`).run();
	if (refresh !== undefined) {
		await db.prepare("INSERT INTO setting VALUES (1, 0, 1, 1, 'Legacy Instance', ?, 0, 1)").bind(refresh).run();
	}
}

async function settings(db) {
	const { results } = await db.prepare(`SELECT register, receive, add_email, many_email, title,
		auto_refresh, register_verify, add_email_verify FROM setting`).all();
	return results;
}

async function withDatabase(run) {
	// This binding is isolated from the pool's default schema and contains only this test's tables.
	const db = env.NOTICE_USER_DB;
	try {
		await run(db);
	} finally {
		await env.kv.delete(KvConst.SETTING);
		await env.kv.delete('roles_seeded_v2');
		await env.kv.delete('oauth_app_seeded_v2');
		const { results } = await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'
			AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'`).all();
		if (results.length) await db.batch(results.map(({ name }) => db.prepare(`DROP TABLE "${name.replaceAll('"', '""')}"`)));
	}
}

describe('setting bootstrap and legacy auto_refresh_time migration', () => {
	it.each([
		{ name: 'an empty legacy table', legacy: true, expected: defaults },
		{ name: 'a fresh database', legacy: false, expected: defaults },
		{ name: 'a populated legacy table', legacy: true, refresh: 17, expected: custom }
	])('loads exactly one setting on the first init and retry for $name', ({ legacy, refresh, expected }) => withDatabase(async db => {
		if (legacy) await createLegacySetting(db, refresh);
		for (let pass = 0; pass < 2; pass++) {
			const state = new Map();
			const result = await dbInit.init({
				env: { ...env, db, admin: '' },
				req: { method: 'POST', header: name => name === 'X-Init-Secret' ? env.jwt_secret : '' },
				get: key => state.get(key), set: (key, value) => state.set(key, value), text: body => body
			});
			expect(result).toBe('success');
			expect(state.get('setting')).toMatchObject({ title: expected.title, autoRefresh: expected.auto_refresh });
			expect(await settings(db)).toEqual([expected]);
			const columns = (await db.prepare("PRAGMA table_info('setting')").all()).results.map(row => row.name);
			expect(columns).not.toContain('auto_refresh_time');
		}
	}), 60000);

	it('reports a failed rename instead of treating it as an already migrated column', async () => {
		const db = env.NOTICE_USER_DB;
		try {
			await db.prepare('CREATE VIEW setting AS SELECT 0 AS auto_refresh_time').run();
			await expect(dbInit.v2_7DB({ env: { db } })).rejects.toThrow(/view/i);
		} finally {
			await db.prepare('DROP VIEW IF EXISTS setting').run();
		}
	});

	it('propagates a failed seed and retries after the column was already renamed', () => withDatabase(async db => {
		const c = { env: { db } };
		await createLegacySetting(db);
		await db.prepare(`CREATE TRIGGER fail_seed BEFORE INSERT ON setting
			BEGIN SELECT RAISE(ABORT, 'setting seed failed'); END`).run();
		await expect(dbInit.intDB(c)).rejects.toThrow('setting seed failed');
		expect(await settings(db)).toEqual([]);
		await db.prepare('DROP TRIGGER fail_seed').run();
		await dbInit.intDB(c);
		expect(await settings(db)).toEqual([defaults]);
	}));

	it('surfaces a failed v2.9 conversion and safely retries the legacy 1 to 5 update', () => withDatabase(async db => {
		const c = { env: { db } };
		await createLegacySetting(db, 1);
		await dbInit.intDB(c);
		await db.prepare(`CREATE TRIGGER fail_update BEFORE UPDATE OF auto_refresh ON setting
			BEGIN SELECT RAISE(ABORT, 'setting update failed'); END`).run();
		await expect(dbInit.v2_9DB(c)).rejects.toThrow('setting update failed');
		expect(await settings(db)).toEqual([{ ...custom, auto_refresh: 1 }]);
		await db.prepare('DROP TRIGGER fail_update').run();
		await dbInit.v2_9DB(c);
		await dbInit.v2_9DB(c);
		expect(await settings(db)).toEqual([{ ...custom, auto_refresh: 5 }]);
	}));
});
