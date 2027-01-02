#!/usr/bin/env node
// D01/D02: trusted local bundles only, never an existing state directory.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildSignedObjectUrl } from '../mail-worker/src/utils/object-token.js';
import { protectedAttachment } from '../mail-worker/test/helpers/protected-attachment.js';

const inventory = await readFile(new URL('../doc/release/pqc-attachment-inventory.sql', import.meta.url), 'utf8');

const workerRequire = createRequire(new URL('../mail-worker/package.json', import.meta.url));
const { Miniflare, NoOpLog } = createRequire(workerRequire.resolve('wrangler'))('miniflare');
const [previous, candidate, compatible, ...extra] = process.argv.slice(2);
if (!previous || !candidate || !compatible || extra.length) throw new Error('Usage: node tests/pqc-upgrade.mjs <pre-A1 index.js> <current index.js> <A1 reader index.js>');
const before = await readFile(previous, 'utf8');
const after = await readFile(candidate, 'utf8');
const reader = await readFile(compatible, 'utf8');
assert.ok(before && after && reader && new Set([before, after, reader]).size === 3, 'use three distinct nonempty bundles');
const bundlePaths = new Map([[before, await realpath(previous)], [after, await realpath(candidate)], [reader, await realpath(compatible)]]);
const secret = () => randomBytes(32).toString('base64url');

async function withWorker(script, state, dual, bindings, run) {
	let runtimeErrors = '';
	const mf = new Miniflare({
		script, scriptPath: bundlePaths.get(script), modulesRoot: dirname(bundlePaths.get(script)),
		modules: true, compatibilityDate: '2025-06-04',
		modulesRules: [{ type: 'CompiledWasm', include: ['**/*.wasm'] }],
		compatibilityFlags: script === after ? ['nodejs_compat'] : ['nodejs_als'],
		host: '127.0.0.1', cf: false, log: new NoOpLog(), bindings,
		// The pre-A1 bundle logs the generated owner address on first boot.
		handleRuntimeStdio(stdout, stderr) {
			stdout.resume();
			stderr.on('data', chunk => { runtimeErrors = (runtimeErrors + chunk.toString()).slice(-8192); });
		},
		outboundService: () => { throw new Error('External network disabled'); },
		d1Databases: dual ? ['USER_DB', 'MAIL_DB'] : ['db'], d1Persist: join(state, 'd1'),
		kvNamespaces: ['kv'], kvPersist: join(state, 'kv')
	});
	try {
		const mail = await mf.getD1Database(dual ? 'MAIL_DB' : 'db');
		const users = dual ? await mf.getD1Database('USER_DB') : mail;
		const kv = await mf.getKVNamespace('kv');
		const init = async () => {
			const res = await mf.dispatchFetch('http://localhost/api/init', {
				method: 'POST', headers: { 'X-Init-Secret': bindings.init_secret }
			});
			const text = await res.text();
			assert.equal(res.status, 200);
			assert.ok(text === 'success', 'init did not return a plain success');
		};
		const download = async (url, status = 200) => {
			const res = await mf.dispatchFetch(new URL(url, 'http://localhost'));
			const bytes = await res.arrayBuffer();
			assert.equal(res.status, status);
			if (status === 200) assert.equal(res.headers.get('cache-control'), 'private, no-store');
			return Buffer.from(bytes);
		};
		return await run({ mail, users, kv, init, download });
	} catch (error) {
		if (error.code !== 'ERR_RUNTIME_FAILURE') throw error;
		let diagnostic = runtimeErrors;
		for (const [key, value] of Object.entries(bindings)) {
			if (/secret|password|token|key|admin/i.test(key) && typeof value === 'string' && value) diagnostic = diagnostic.replaceAll(value, '[REDACTED]');
		}
		diagnostic = diagnostic.replace(/[\w.+-]+@[\w.-]+/g, '[REDACTED_EMAIL]');
		throw new Error(`Upgrade runtime failed (${script === before ? 'pre-A1' : script === after ? 'current' : 'A1-reader'}): ${diagnostic || 'no runtime diagnostic received'}`, { cause: error });
	} finally {
		await mf.dispose();
	}
}

async function schema({ mail, users }) {
	const tables = ['attachments', 'attachment_object'];
	const columns = {};
	for (const table of tables) {
		columns[table] = (await mail.prepare(`SELECT name,type,"notnull",dflt_value,pk FROM pragma_table_info(?) ORDER BY name`)
			.bind(table).all()).results;
	}
	assert.ok(columns.attachments.some(c => c.name === 'storage_format' && c.notnull && c.dflt_value === "'legacy'"));
	assert.ok(columns.attachments.some(c => c.name === 'object_ref' && !c.notnull));
	const indexes = (await mail.prepare(`SELECT name,sql FROM sqlite_master WHERE type='index'
		AND tbl_name IN ('attachments','attachment_object') AND sql IS NOT NULL ORDER BY name`).all()).results;
	for (const name of ['idx_attachments_object_ref', 'idx_attachment_object_active', 'idx_attachment_object_kid', 'idx_attachment_object_cleanup']) {
		assert.ok(indexes.some(index => index.name === name), `missing ${name}`);
	}
	if (users !== mail) {
		assert.equal(await users.prepare("SELECT name FROM sqlite_master WHERE name IN ('attachments','attachment_object')").first(), null);
		assert.equal(await mail.prepare("SELECT name FROM sqlite_master WHERE name IN ('role','user')").first(), null);
	}
	// PRAGMA table_info does not describe CHECKs. Test the effective rule even
	// when an interrupted ALTER left a plain object_ref column in the snapshot.
	const guards = (await mail.prepare(`SELECT name,sql FROM sqlite_master WHERE type='trigger'
		AND tbl_name='attachments' AND name GLOB 'trg_attachment_reference_*' ORDER BY name`).all()).results;
	assert.deepEqual(guards.map(row => row.name), ['trg_attachment_reference_insert', 'trg_attachment_reference_update']);
	const key = `attachments/${randomUUID()}`;
	const insert = mail.prepare('INSERT INTO attachments(user_id,email_id,account_id,key,storage_format,object_ref) VALUES(0,0,0,?,?,?)');
	try {
		await insert.bind(key, 'legacy', null).run();
		for (const [format, ref] of [['legacy', randomUUID()], ['aead_v1', null], ['aead_v1', ''], ['aead_v1', 'x'.repeat(129)]]) {
			await assert.rejects(insert.bind(key, format, ref).run(), /Invalid attachment reference/);
			await assert.rejects(mail.prepare('UPDATE attachments SET storage_format=?,object_ref=? WHERE key=?')
				.bind(format, ref, key).run(), /Invalid attachment reference/);
		}
		assert.equal(await mail.prepare("SELECT COUNT(*) AS n FROM attachments WHERE key=? AND storage_format='legacy' AND object_ref IS NULL").bind(key).first('n'), 1);
	} finally {
		await mail.prepare('DELETE FROM attachments WHERE key=?').bind(key).run();
	}
	return { columns, indexes, guards };
}

async function bootstrap({ mail, users }, admin) {
	const roles = await users.prepare('SELECT role_code,is_default FROM role ORDER BY role_code').all();
	assert.deepEqual(roles.results.map(r => r.role_code), ['master', 'moderator', 'user_base', 'user_lv0', 'user_lv1', 'visitor']);
	assert.deepEqual(roles.results.filter(r => r.is_default).map(r => r.role_code), ['user_base']);
	const owner = await users.prepare(`SELECT u.user_id FROM user u JOIN role r ON r.role_id=u.type
		WHERE r.role_code='master' AND u.email=?`).bind(admin).first();
	assert.ok(owner);
	assert.equal(await users.prepare('SELECT count(*) AS n FROM user').first('n'), 1);
	const accounts = await mail.prepare('SELECT user_id,account_id FROM account WHERE email=?').bind(admin).all();
	assert.equal(accounts.results.length, 1);
	assert.equal(accounts.results[0].user_id, owner.user_id);
	return accounts.results[0];
}

async function protectedRestore(directory, dual, bindings, owner, legacyUrl, legacyBytes) {
	const state = join(directory, 'restored');
	const fixture = await protectedAttachment({ userId: owner.user_id, accountId: owner.account_id, backend: 'KV', size: 233 });
	const { object: o, registry, ciphertext, plaintext } = fixture;
	const key = `attachments/${randomUUID()}`;
	const url = await buildSignedObjectUrl({ env: bindings }, key, { userId: o.userId });
	const readable = { ...bindings, attachment_keyring: JSON.stringify(registry) };
	await withWorker(after, state, dual, readable, async ({ mail, kv, download }) => {
		// Seed the private fixture directly in disposable storage, not through a product writer.
		const emailId = await mail.prepare('SELECT email_id FROM attachments WHERE user_id=? AND account_id=?')
			.bind(o.userId, o.accountId).first('email_id');
		await mail.batch([
			mail.prepare(`INSERT INTO attachment_object(object_ref,generation,user_id,account_id,backend,physical_key,
				format,kid,wrapped_dek,iv,plain_bytes,stored_bytes,state) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
				.bind(o.objectRef, o.generation, o.userId, o.accountId, o.backend, o.physicalKey, o.format, o.kid,
					o.wrappedDek, o.iv, o.plainBytes, o.storedBytes, o.state),
			mail.prepare(`INSERT INTO attachments(user_id,account_id,email_id,key,size,storage_format,object_ref)
				VALUES(?,?,?,?,?,?,?)`).bind(o.userId, o.accountId, emailId, key, o.plainBytes, o.format, o.objectRef)
		]);
		await kv.put(o.physicalKey, ciphertext);
		await kv.put(key, randomBytes(31));
		assert.ok((await download(url)).equals(plaintext));
		const { results } = await mail.prepare(inventory).all();
		assert.equal(results.length, 3);
		assert.ok(results.some(row => row.status === 'legacy' && row.backend === 'unresolved' && row.items === 1));
		assert.ok(results.some(row => row.status === 'mapped' && row.ownership === 'matched' && row.known_plain_bytes === plaintext.length));
		assert.ok(results.some(row => row.status === 'active' && row.backend === 'KV' && row.stored_bytes === ciphertext.length));
	});
	const copy = join(directory, 'protected');
	await cp(state, copy, { recursive: true, force: false, errorOnExist: true });
	// Roll back code only, never the schema or keys. Do not run the old initializer.
	await withWorker(reader, copy, dual, readable, async ({ download }) => {
		assert.ok((await download(legacyUrl)).equals(legacyBytes), 'older reader: legacy');
		assert.ok((await download(url)).equals(plaintext), 'older reader: protected');
	});
	const missing = { ...bindings, attachment_keyring: JSON.stringify([registry[0]]) };
	await withWorker(after, copy, dual, missing, async ({ download }) => {
		await download(url, 404);
		assert.ok((await download(legacyUrl)).equals(legacyBytes), 'legacy remains independent of the keyring');
	});
	await withWorker(after, copy, dual, readable, async ({ init, download }) => {
		await init();
		assert.ok((await download(url)).equals(plaintext), 'restored protected bytes with original key version');
	});
}

async function concurrentInit({ init }) {
	// Settle both requests before the next check or teardown of a failed run.
	const results = await Promise.allSettled([init(), init()]);
	for (const result of results) if (result.status === 'rejected') throw result.reason;
	await init();
}

async function permissions(users) {
	return (await users.prepare('SELECT role_id,perm_id FROM role_perm ORDER BY role_id,perm_id').all()).results;
}

async function exercise(directory, dual) {
	const bindings = {
		init_secret: secret(), jwt_secret: secret(), admin_initial_password: secret(), admin: `${randomUUID()}@example.invalid`,
		ENVIRONMENT: 'test', domain: ['example.invalid'], ALLOW_URL_INIT: 'false', EMAIL_OUTBOUND_ENABLED: 'false', orm_log: false
	};
	const cold = await withWorker(after, join(directory, 'cold'), dual, bindings, async ctx => {
		await concurrentInit(ctx);
		await bootstrap(ctx, bindings.admin);
		assert.equal(await ctx.users.prepare('SELECT role_id FROM role_perm GROUP BY role_id, perm_id HAVING count(*) > 1').first(), null);
		return schema(ctx);
	});
	const snapshot = join(directory, 'snapshot');
	const key = `attachments/${randomUUID()}`;
	const payload = randomBytes(127);
	const { owner, url, grants } = await withWorker(before, snapshot, dual, bindings, async ctx => {
		await ctx.init();
		const { mail, users, kv } = ctx;
		assert.equal(await mail.prepare("SELECT 1 FROM pragma_table_info('attachments') WHERE name IN ('storage_format','object_ref')").first(), null);
		assert.equal(await mail.prepare("SELECT 1 FROM sqlite_master WHERE name='attachment_object'").first(), null);
		const owner = await bootstrap(ctx, bindings.admin);
		const { user_id, account_id } = owner;
		const message = await mail.prepare('INSERT INTO email(user_id,account_id) VALUES(?,?)').bind(user_id, account_id).run();
		await mail.prepare('INSERT INTO attachments(user_id,account_id,email_id,key,size) VALUES(?,?,?,?,?)')
			.bind(user_id, account_id, message.meta.last_row_id, key, payload.length).run();
		await kv.put(key, payload);
		const url = await buildSignedObjectUrl({ env: bindings }, key, { userId: user_id });
		assert.ok(payload.equals(await ctx.download(url)), 'legacy bytes before migration');
		return { owner, url, grants: await permissions(users) };
	});
	// Copy after the old runtime has closed its files. Never upgrade the recovery point in place.
	for (const variant of ['restored', 'storage_format', 'object_ref']) {
		const restored = join(directory, variant);
		await cp(snapshot, restored, { recursive: true, force: false, errorOnExist: true });
		await withWorker(after, restored, dual, bindings, async ctx => {
			const { mail, users } = ctx;
			if (variant === 'storage_format') await mail.prepare("ALTER TABLE attachments ADD COLUMN storage_format TEXT NOT NULL DEFAULT 'legacy'").run();
			if (variant === 'object_ref') {
				await mail.prepare('ALTER TABLE attachments ADD COLUMN object_ref TEXT').run();
				// Reproduce an interrupted seed without dropping the rest of either permission group.
				await users.prepare('DELETE FROM perm WHERE perm_id IN (32,36)').run();
			}
			await concurrentInit(ctx);
			assert.equal(await users.prepare(`SELECT count(*) AS n FROM perm WHERE
				(perm_id=32 AND perm_key='analysis:query') OR (perm_id=36 AND perm_key='reg-key:delete')`).first('n'), 2);
			assert.deepEqual(await schema(ctx), cold);
			assert.deepEqual(await bootstrap(ctx, bindings.admin), owner);
			assert.deepEqual(await permissions(users), grants);
			assert.equal(await mail.prepare("SELECT count(*) AS n FROM attachments WHERE storage_format='legacy' AND object_ref IS NULL").first('n'), 1);
			assert.equal(await mail.prepare('SELECT count(*) AS n FROM attachment_object').first('n'), 0);
			assert.ok(payload.equals(await ctx.download(url)), 'legacy bytes after migration');
		});
	}
	await protectedRestore(directory, dual, bindings, owner, url, payload);
}

for (const mode of ['single', 'dual']) {
	const directory = await mkdtemp(join(await realpath(tmpdir()), 'epomail-pqc-upgrade-'));
	try {
		await exercise(directory, mode === 'dual');
	} finally {
		await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
		await assert.rejects(stat(directory), { code: 'ENOENT' });
	}
	console.log(`D01 ${mode}: clean install, restored and partial upgrades, concurrent init, replay, legacy and protected downloads, inventory, missing key and cleanup passed`);
	console.log(`D02 ${mode}: both formats read with earlier A1 bundle`);
}
