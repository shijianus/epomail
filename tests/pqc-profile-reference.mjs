// Explicit E0 independent interop, offline after separately verified setup.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pgp from 'openpgp';
import { createPqcProfile, PQC_PROFILE } from '../scripts/lib/pqc-profile.mjs';
import { referenceJars, REFERENCE_JARS, REFERENCE_VERSION } from '../scripts/lib/pqc-reference.mjs';

const [directory, reportFile] = process.argv.slice(2);
if (!directory || !path.isAbsolute(directory) || process.argv.length > 4) throw Error('Expected absolute verified JAR directory and optional report file');
const jars = await referenceJars(directory);
const work = mkdtempSync(path.join(tmpdir(), 'epomail-pqc-reference-'));
const source = fileURLToPath(new URL('./fixtures/pqc/PqcReference.java', import.meta.url));
const env = Object.fromEntries(['PATH', 'JAVA_HOME', 'SystemRoot', 'WINDIR', 'TMP', 'TEMP']
  .filter(key => process.env[key]).map(key => [key, process.env[key]]));
const report = { schema: 'epomail.pqc.independent-interop.v1', observedAt: new Date().toISOString(),
  profile: PQC_PROFILE, implementations: ['OpenPGP.js 6.4.0', `Bouncy Castle ${REFERENCE_VERSION}`],
  dependencyDigests: REFERENCE_JARS, checks: [], cleanup: {} };
const client = createPqcProfile(pgp);
let handle, alice;
const passA = randomBytes(32).toString('base64url'), passB = randomBytes(32).toString('base64url');
function run(executable, args, marker) {
  const result = spawnSync(executable, args, { env, cwd: work, windowsHide: true,
    encoding: 'utf8', timeout: 120000, maxBuffer: 65536, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error || result.status !== 0 || (marker && !result.stdout.includes(marker))) {
    console.error('Reference process:', executable, 'exit:', result.status, result.stderr?.slice(0, 1000));
    throw Error('REFERENCE_PROCESS_FAILED');
  }
}
const cp = [...jars, work].join(path.delimiter);
try {
  run('javac', ['-cp', cp, '-d', work, source]);
  writeFileSync(path.join(work, 'reference.pass'), passB, { mode: 0o600, flag: 'wx' });
  run('java', ['-cp', cp, 'PqcReference', 'generate', work], 'REFERENCE_GENERATED');
  const certB = readFileSync(path.join(work, 'reference-cert.pgp'));
  const keyB = await pgp.readKey({ binaryKey: certB });
  await client.inspectCertificate(certB, keyB.getFingerprint());
  report.checks.push({ id: 'INDEPENDENT-GENERATED-V6-30-35-CERTIFICATE', status: 'PASS' });
  alice = await client.generate(passA);
  handle = await client.restore(alice.backup, passA, alice.fingerprint);
  const input = randomBytes(128 * 1024);
  const ciphertext = await client.encrypt(input, handle, certB, keyB.getFingerprint());
  for (const [name, value] of Object.entries({ 'primary.pass': passA, 'primary-cert.pgp': alice.publicCertificate,
    'primary-backup.pgp': alice.backup, 'payload.bin': input, 'primary-message.pgp': ciphertext })) {
    writeFileSync(path.join(work, name), value, { mode: 0o600, flag: 'wx' });
  }
  run('java', ['-cp', cp, 'PqcReference', 'roundtrip', work], 'INDEPENDENT_BIDIRECTIONAL_PASS');
  report.checks.push({ id: 'JS-TO-BC-BOTH-RECIPIENTS-RESTORE-DECRYPT-AND-VERIFY', status: 'PASS', payloadBytes: input.length });
  const reply = readFileSync(path.join(work, 'reference-message.pgp'));
  assert.deepEqual((await client.decrypt(reply, handle, certB, keyB.getFingerprint())).bytes, new Uint8Array(input));
  // Reference backup parameters are library defaults; check the standard
  // Argon2id+AEAD format without changing the primary adapter's own test budget.
  const encryptedB = await pgp.readPrivateKey({ binaryKey: readFileSync(path.join(work, 'reference-backup.pgp')) });
  assert.equal(encryptedB.isDecrypted(), false);
  for (const { keyPacket } of encryptedB.getKeys()) {
    assert.equal(keyPacket.s2kUsage, 253); assert.equal(keyPacket.s2k.type, 'argon2');
  }
  const restoredB = await pgp.decryptKey({ privateKey: encryptedB, passphrase: passB });
  const result = await pgp.decrypt({ message: await pgp.readMessage({ binaryMessage: reply }), decryptionKeys: restoredB,
    verificationKeys: keyB, expectSigned: true, format: 'binary' });
  assert.equal(result.signatures.length, 1); await result.signatures[0].verified;
  assert.deepEqual(result.data, new Uint8Array(input));
  report.checks.push({ id: 'BC-TO-JS-BOTH-RECIPIENTS-RESTORE-DECRYPT-AND-VERIFY', status: 'PASS', payloadBytes: input.length });
  ciphertext.fill(0); reply.fill(0); input.fill(0);
  report.passed = true;
} catch {
  report.passed = false; report.error = 'INDEPENDENT_INTEROP_FAILED'; process.exitCode = 1;
} finally {
  client.lock(handle); alice?.backup.fill(0);
  // Verify the absolute deletion target belongs to the generated temp parent.
  const absolute = realpathSync(work), parent = realpathSync(tmpdir());
  if (path.dirname(absolute) !== parent || !path.basename(absolute).startsWith('epomail-pqc-reference-')) throw Error('Unsafe cleanup target');
  rmSync(absolute, { recursive: true, force: true, maxRetries: 3 });
  assert.equal(existsSync(absolute), false);
  report.cleanup.disposableKeysMessagesPassphrasesAndClassesRemoved = true;
  report.productionEnabled = false; report.gate = 'BLOCKED_PENDING_DEVICE_BUDGET_AND_REVIEW';
  if (reportFile) writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
