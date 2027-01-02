import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { createRequire } from 'node:module';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import wabtFactory from 'wabt';
import { pbkdf2Sha256Cooperative } from '../mail-worker/src/utils/pbkdf2-cooperative.js';

const require = createRequire(new URL('../mail-worker/package.json', import.meta.url));
const { pbkdf2 } = require('@noble/hashes/pbkdf2.js');
const { sha256 } = require('@noble/hashes/sha256.js');
const bytes = value => new TextEncoder().encode(value);
for (const [password, salt, iterations] of [
	['password', 'salt', 1], ['pa\0ss', 'sa\0lt', 4096],
	['Pässwörd🔑測試', '鹽🧂', 100001], ['synthetic-secret', 'synthetic-salt', 210000],
	['upper-bound', '', 840000]
]) {
	test(`cooperative PBKDF2 matches native and noble at ${iterations} rounds`, async () => {
		const actual = await pbkdf2Sha256Cooperative(bytes(password), bytes(salt), iterations);
		assert.deepEqual(Buffer.from(actual), pbkdf2Sync(password, salt, iterations, 32, 'sha256'));
		assert.deepEqual(actual, pbkdf2(sha256, bytes(password), bytes(salt), { c: iterations, dkLen: 32 }));
	});
}
test('high-iteration derivation releases the event loop without changing inputs', async () => {
	const password = bytes('local-only-secret');
	const salt = bytes('local-only-salt');
	const originalPassword = password.slice();
	const originalSalt = salt.slice();
	let yielded = false;
	const timer = setTimeout(() => { yielded = true; }, 0);
	try {
		await pbkdf2Sha256Cooperative(password, salt, 100001);
		assert.equal(yielded, true);
		assert.deepEqual(password, originalPassword);
		assert.deepEqual(salt, originalSalt);
	} finally { clearTimeout(timer); }
});

test('accelerated derivations keep long-password and concurrent instances compatible', async () => {
	const cases = [
		['x'.repeat(65), 'long-salt'.repeat(20), 65537],
		['密碼'.repeat(80), '鹽\0🧂', 210000],
		['independent-instance', '', 131073]
	];
	const actual = await Promise.all(cases.map(([password, salt, rounds]) =>
		pbkdf2Sha256Cooperative(bytes(password), bytes(salt), rounds)));
	for (const [index, [password, salt, rounds]] of cases.entries()) {
		assert.deepEqual(Buffer.from(actual[index]), pbkdf2Sync(password, salt, rounds, 32, 'sha256'));
	}
});
test('invalid input is rejected before derivation', async () => {
	for (const iterations of [0, -1, 840001, NaN, 1.5]) {
		await assert.rejects(pbkdf2Sha256Cooperative(bytes('x'), bytes('y'), iterations), TypeError);
	}
	await assert.rejects(pbkdf2Sha256Cooperative('not-bytes', bytes('y'), 1), TypeError);
});

test('derivation owns its asynchronous inputs and returns an independent result', async () => {
	const password = bytes('native-path'), salt = bytes('synthetic-salt');
	const expected = pbkdf2Sync(password, salt, 210000, 32, 'sha256');
	const pending = pbkdf2Sha256Cooperative(password, salt, 210000);
	password.fill(0); salt.fill(0);
	assert.deepEqual(Buffer.from(await pending), expected);
});

test('reviewable WAT reproduces the exact established production module', async () => {
	const wabt = await wabtFactory();
	const source = readFileSync(new URL('../mail-worker/src/utils/pbkdf2-sha256.wat', import.meta.url), 'utf8');
	const module = wabt.parseWat('pbkdf2-sha256.wat', source);
	try {
		module.validate();
		const rebuilt = Buffer.from(module.toBinary({ canonicalize_lebs: true, relocatable: false, write_debug_names: false }).buffer);
		assert.deepEqual(rebuilt, readFileSync(new URL('../mail-worker/src/utils/pbkdf2-sha256.wasm', import.meta.url)));
	} finally { module.destroy(); }
});

test('the deployed accelerator is used and all instance memory is cleared', async t => {
	const NativeInstance = WebAssembly.Instance;
	const memories = [];
	t.mock.method(WebAssembly, 'Instance', function (module, imports) {
		const instance = new NativeInstance(module, imports);
		memories.push(instance.exports.memory);
		return instance;
	});
	const result = await pbkdf2Sha256Cooperative(bytes('accelerator-path'), bytes('synthetic-salt'), 210000);
	assert.deepEqual(Buffer.from(result), pbkdf2Sync('accelerator-path', 'synthetic-salt', 210000, 32, 'sha256'));
	assert.equal(memories.length, 1, 'A slow fallback cannot satisfy this regression');
	assert.ok(new Uint8Array(memories[0].buffer).every(value => value === 0));
});
