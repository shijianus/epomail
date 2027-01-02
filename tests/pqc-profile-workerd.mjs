// E0 public-certificate/challenge verification in the real deployment runtime.
// No private key, passphrase or mail content crosses into the Worker.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import * as pgp from 'openpgp';
import { createPqcProfile, PQC_PROFILE } from '../scripts/lib/pqc-profile.mjs';

const require = createRequire(new URL('../mail-worker/package.json', import.meta.url));
const runtimeRequire = createRequire(require.resolve('wrangler'));
const { build } = runtimeRequire('esbuild');
const { Miniflare, NoOpLog } = runtimeRequire('miniflare');
const report = { schema: 'epomail.pqc.e0-workerd.v1', observedAt: new Date().toISOString(),
  profile: PQC_PROFILE, scope: 'isolated-public-verification-only', checks: [], cleanup: {}, productionEnabled: false };
const client = createPqcProfile(pgp);
let mf, identity, handle;
try {
  const bundle = await build({ stdin: { resolveDir: process.cwd(), contents: `
    import * as pgp from 'openpgp';
    import {createPqcProfile} from './scripts/lib/pqc-profile.mjs';
    const profile=createPqcProfile(pgp);
    export default {async fetch(request){
      try {
        const input=await request.json();
        const bytes=key=>Uint8Array.from(input[key]);
        const cert=await profile.inspectCertificate(bytes('certificate'),input.fingerprint);
        await profile.verify(bytes('challenge'),bytes('signature'),bytes('certificate'),input.fingerprint);
        return Response.json({ok:true,cert});
      } catch(error){return Response.json({ok:false,code:error.code||'RUNTIME_FAILURE'},{status:400});}
    }};` }, bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022', external: ['node:crypto'] });
  const script = bundle.outputFiles[0].text;
  report.bundle = { bytes: Buffer.byteLength(script), gzipBytes: gzipSync(script).length,
    productionWorkerDelta: 0 };
  mf = new Miniflare({ modules: true, script, compatibilityDate: '2025-06-04',
    compatibilityFlags: ['nodejs_compat'], log: new NoOpLog() });
  const passphrase = randomBytes(32).toString('base64url');
  identity = await client.generate(passphrase);
  handle = await client.restore(identity.backup, passphrase, identity.fingerprint);
  const challenge = randomBytes(32), signature = await client.sign(challenge, handle);
  const input = { certificate: [...identity.publicCertificate], fingerprint: identity.fingerprint,
    challenge: [...challenge], signature: [...signature] };
  const invoke = async body => {
    const response = await mf.dispatchFetch('http://localhost/verify', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const valid = await invoke(input);
  assert.equal(valid.status, 200); assert.equal(valid.body.ok, true);
  assert.deepEqual(valid.body.cert, { profile: PQC_PROFILE, fingerprint: identity.fingerprint,
    primaryAlgorithm: 30, encryptionAlgorithm: 35, version: 6 });
  report.checks.push({ id: 'NODE-TO-WORKER-COMPOSITE-CHALLENGE', status: 'PASS' });
  const altered = [...input.challenge]; altered[0] ^= 1;
  const rejected = await invoke({ ...input, challenge: altered });
  assert.equal(rejected.status, 400); assert.equal(rejected.body.code, 'SIGNATURE_INVALID');
  report.checks.push({ id: 'WORKER-REJECTS-ALTERED-CHALLENGE', status: 'PASS' });
  const wrong = await invoke({ ...input, fingerprint: '0'.repeat(64) });
  assert.equal(wrong.status, 400); assert.equal(wrong.body.code, 'FINGERPRINT_MISMATCH');
  report.checks.push({ id: 'WORKER-REJECTS-WRONG-FINGERPRINT', status: 'PASS' });
  report.passed = true;
} catch (error) {
  report.passed = false; report.error = error.name === 'AssertionError' ? 'E0_ASSERTION_FAILED' : 'E0_RUNTIME_FAILED';
  console.error(error.message.slice(0, 250)); process.exitCode = 1;
} finally {
  client.lock(handle); identity?.backup.fill(0);
  await mf?.dispose();
  report.cleanup = { privateHandleLocked: true, backupBufferCleared: true, runtimeDisposed: true, persistentStorageUsed: false };
  if (process.env.EPOMAIL_PQC_WORKER_REPORT) writeFileSync(process.env.EPOMAIL_PQC_WORKER_REPORT, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
