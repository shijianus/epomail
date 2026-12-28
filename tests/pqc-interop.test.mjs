import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectPackages, parseGpg, probeGpg } from '../scripts/pqc-interop-check.mjs';

const script = fileURLToPath(new URL('../scripts/pqc-interop-check.mjs', import.meta.url));
// Synthetic inventory metadata only: no keys, messages or cryptographic test vectors.
const version = `gpg (GnuPG) 0.0.1\r\nlibgcrypt 0.0.2-test\r\nHome: ${randomUUID()}\r\n`;
function config(ids) {
  return [`cfg:pubkey:${ids.join(';')}`, `cfg:pubkeyname:${ids.map(id => `TEST${id}`).join(';')}`,
    'cfg:ciphername:AES256', 'cfg:compressname:Uncompressed'].join('\r\n');
}

test('package survey distinguishes a missing pnpm store from no matches and ignores hash strings', () => {
  const dir = mkdtempSync(join(tmpdir(), 'epomail-e0-packages-'));
  try {
    const name = `@example/openpgp-${randomUUID()}`;
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ devDependencies: { [name]: '1.0.0', '@noble/hashes': '1' } }));
    writeFileSync(join(dir, 'pnpm-lock.yaml'), ["lockfileVersion: '9.0'", 'packages:', '',
      `  '${name}@1.0.0':`, '    resolution: {integrity: sha512-openpgp}', '  postal-mime@1.0.0:',
      'snapshots:', '  openpgp@0.0.1: {}'].join('\n'));
    assert.deepEqual(inspectPackages(dir), { declared: [name], locked: [`${name}@1.0.0`], installed: null });
    const store = join(dir, 'node_modules', '.pnpm');
    mkdirSync(store, { recursive: true });
    assert.deepEqual(inspectPackages(dir).installed, []);
    mkdirSync(join(store, `${name.replace('/', '+')}@1.0.0`));
    assert.deepEqual(inspectPackages(dir).installed, [`${name}@1.0.0`]);
    writeFileSync(join(dir, 'pnpm-lock.yaml'), 'unknown');
    assert.throws(() => inspectPackages(dir), /lock format/);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    assert.equal(existsSync(dir), false);
  }
});

test('only exact public-key IDs count; an advertised pair is not an interop result', () => {
  assert.deepEqual(parseGpg(version, config([1, 22, 135, 130])).missingPublicKeyIds, [35, 30]);
  assert.deepEqual(parseGpg(version, config([30])).missingPublicKeyIds, [35]);
  assert.deepEqual(parseGpg(version, config([35])).missingPublicKeyIds, [30]);
  assert.deepEqual(parseGpg(version, config([30, 35])), {
    version: '0.0.1', libgcrypt: '0.0.2-test', publicKeyIds: [30, 35], publicKeyNames: ['TEST30', 'TEST35'],
    advertisesAES256: true, advertisesUncompressed: true, missingPublicKeyIds: []
  });
});

test('missing, malformed and duplicate evidence cannot imply support or absence', () => {
  const valid = config([30, 35]);
  assert.throws(() => parseGpg('', valid));
  for (const text of ['', 'cfg:pubkey:30;35', valid.replace('30;35', '30;35x'), `${valid}\ncfg:pubkey:30;35`]) {
    assert.throws(() => parseGpg(version, text));
  }
});

test('probe isolates both read-only queries and removes the temporary home on success and failure', () => {
  for (const fail of [false, true]) {
    let home;
    const calls = [];
    const marker = randomUUID();
    const run = (_file, args, options) => {
      home ??= options.cwd;
      assert.equal(options.cwd, home);
      assert.equal(options.env.HOME, home);
      assert.equal(options.env.GNUPGHOME, '.');
      assert.equal(options.stdio[0], 'ignore');
      assert.deepEqual(args.slice(0, 8), ['--no-options', '--homedir', '.', '--batch', '--no-tty',
        '--no-autostart', '--no-default-keyring', '--disable-dirmngr']);
      calls.push(args.slice(8));
      writeFileSync(join(home, marker), marker);
      if (calls.length === 1) return { status: 0, stdout: version };
      return fail ? { status: 1, stderr: marker } : { status: 0, stdout: config([22]) };
    };
    if (fail) assert.throws(() => probeGpg('synthetic', run), { message: 'GnuPG inventory failed' });
    else assert.deepEqual(probeGpg('synthetic', run).missingPublicKeyIds, [35, 30]);
    assert.deepEqual(calls, [['--version'], ['--with-colons', '--list-config', 'pubkey pubkeyname ciphername compressname']]);
    assert.equal(existsSync(home), false);
  }
});

test('real local inventory exits blocked, never as a successful PQC or backup test', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 65_000 });
  assert.equal(result.status, 2, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.profile, 'epm-openpgp-pq-v1');
  assert.equal(report.scope, 'local-inventory-only');
  assert.equal(report.gate, 'BLOCKED');
  assert.ok(report.unverified.includes('protected-backup-restore'));
  assert.ok(report.unverified.includes('independent-bidirectional-interop'));
  assert.doesNotMatch(result.stdout, /Home:|epomail-e0-/);
});
