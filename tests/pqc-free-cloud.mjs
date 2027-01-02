// Opt-in measurement of the pinned E0 public verifier on a disposable Worker.
// Does not claim key-directory, encrypted-mail UI, or public-beta acceptance.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import * as pgp from 'openpgp';
import { createPqcProfile, PQC_PROFILE } from '../scripts/lib/pqc-profile.mjs';
import { cloudflareClient, tailWorker, verifyFreePlan, waitForDiagnosticReady, summarizeFreeRuntime, deleteDiagnosticWorker, cloudEvidenceIdentity } from '../scripts/lib/cloudflare-diagnostics.mjs';

const { values } = parseArgs({ options: { account: { type: 'string' }, report: { type: 'string' }, artifact: { type: 'string' }, samples: { type: 'string', default: '30' }, runtime: { type: 'string', default: 'stateless' } } });
if (!values.report) throw Error('An evidence output path is required');
if (!['stateless', 'durable'].includes(values.runtime)) throw Error('Invalid runtime');
const durable = values.runtime === 'durable';
const count = Number(values.samples);
if (!Number.isSafeInteger(count) || count < 3 || count > 120) throw Error('Samples must be 3–120');
const api = await cloudflareClient(values.account);
const require = createRequire(new URL('../mail-worker/package.json', import.meta.url));
const { build } = createRequire(require.resolve('wrangler'))('esbuild');
const name = `epomail-pqc-probe-${randomUUID().slice(0, 8)}`, token = randomBytes(32).toString('hex');
const profile = createPqcProfile(pgp);
const report = { schema: 'epomail.pqc.free-cloud.v1', observedAt: new Date().toISOString(), profile: PQC_PROFILE,
  ...await cloudEvidenceIdentity(values.artifact),
  scope: 'isolated-E0-public-certificate-and-composite-challenge-verification-only', runtime: values.runtime, productionEnabled: false, samples: [], cleanup: {} };
let identity, handle, tail, attempted = false, classCreated = false;
try {
  attempted = true;
  report.freePlan = await verifyFreePlan(api, name);
  const bundle = await build({ stdin: { resolveDir: process.cwd(), contents: `
    import * as pgp from 'openpgp';
    ${durable ? "import {DurableObject} from 'cloudflare:workers';" : ''}
    import {createPqcProfile} from './scripts/lib/pqc-profile.mjs';
    const profile=createPqcProfile(pgp);
    const verifier={async fetch(request,env){
      if(request.headers.get('x-probe-token')!==env.PROBE_TOKEN)return new Response(null,{status:404});
      if(new URL(request.url).pathname==='/ready')return Response.json({ready:true});
      try {
        const raw=await request.text();if(raw.length>131072)return new Response(null,{status:413});
        const input=JSON.parse(raw),bytes=key=>Uint8Array.from(input[key]);
        await profile.verify(bytes('challenge'),bytes('signature'),bytes('certificate'),input.fingerprint);
        return Response.json({ok:true},{headers:{'cache-control':'no-store'}});
      } catch(error){return Response.json({ok:false,code:error.code||'RUNTIME_FAILURE'},{status:400,headers:{'cache-control':'no-store'}});}
    }};
    ${durable ? `export class FreePqcVerifier extends DurableObject{async fetch(r){return verifier.fetch(r,this.env)}}
      export default {async fetch(r,e){if(r.headers.get('x-probe-token')!==e.PROBE_TOKEN)return new Response(null,{status:404});return e.VERIFIER.get(e.VERIFIER.idFromName('pqc-verifier-v1')).fetch(r)}};` : 'export default verifier;'}
    ` }, bundle: true, write: false, minify: true, format: 'esm', platform: 'browser', target: 'es2022', external: ['node:crypto', 'cloudflare:workers'] });
  const script = bundle.outputFiles[0].text;
  report.bundle = { bytes: Buffer.byteLength(script), gzipBytes: gzipSync(script).length, sha256: createHash('sha256').update(script).digest('hex') };
  const passphrase = randomBytes(32).toString('base64url');
  identity = await profile.generate(passphrase);
  handle = await profile.restore(identity.backup, passphrase, identity.fingerprint);
  const challenge = randomBytes(32), signature = await profile.sign(challenge, handle);
  const input = { certificate: [...identity.publicCertificate], fingerprint: identity.fingerprint, challenge: [...challenge], signature: [...signature] };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({ main_module: 'index.js', compatibility_date: '2025-06-04',
    compatibility_flags: ['nodejs_compat'], bindings: [{ type: 'secret_text', name: 'PROBE_TOKEN', text: token },
      ...(durable ? [{ type: 'durable_object_namespace', name: 'VERIFIER', class_name: 'FreePqcVerifier' }] : [])],
    ...(durable ? { migrations: { new_tag: 'pqc-runtime-v1', steps: [{ new_sqlite_classes: ['FreePqcVerifier'] }] } } : {}) })], { type: 'application/json' }));
  form.append('index.js', new Blob([script], { type: 'application/javascript+module' }), 'index.js');
  attempted = true;
  const uploaded = await api(`/workers/scripts/${name}`, { method: 'PUT', body: form });
  classCreated = durable;
  report.worker = name; report.versionId = uploaded.version?.id || null;
  await api(`/workers/scripts/${name}/subdomain`, { method: 'POST', body: { enabled: true, previews_enabled: false } });
  const { subdomain } = await api('/workers/subdomain');
  const origin = `https://${name}.${subdomain}.workers.dev`;
  tail = await tailWorker(api, name);
  report.readiness = await waitForDiagnosticReady(origin, token, tail);
  assert.ok(report.readiness.ready, 'readiness must have a real execution log');
  for (let i = 0; i < count; i++) {
    const variant = i % 3 === 0 ? 'valid' : i % 3 === 1 ? 'altered-challenge' : 'wrong-fingerprint';
    const body = { ...input };
    if (variant === 'altered-challenge') { body.challenge = [...input.challenge]; body.challenge[0] ^= 1; }
    if (variant === 'wrong-fingerprint') body.fingerprint = '0'.repeat(64);
    const pathname = '/verify/sample' + String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26);
    const sample = { index: i + 1, path: pathname, variant }, started = Date.now();
    try {
      const r = await fetch(origin + pathname, { method: 'POST', headers: { 'x-probe-token': token, 'x-epomail-probe-sample': pathname.split('/').at(-1), 'content-type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
      const raw = await r.text(); let j; try { j = JSON.parse(raw); } catch {}
      Object.assign(sample, { httpStatus: r.status, networkMs: Date.now() - started, ray: r.headers.get('cf-ray'),
        code: j?.code || null, edgeErrorCode: /error\s*(?:code[: ]\s*)?(\d{4})/i.exec(raw)?.[1] || null,
        correct: variant === 'valid' ? r.status === 200 && j?.ok === true : r.status === 400 && j?.ok === false && j?.code === (variant === 'altered-challenge' ? 'SIGNATURE_INVALID' : 'FINGERPRINT_MISMATCH') });
    } catch (e) { sample.networkError = e.name; sample.correct = false; }
    sample.tail = await tail.waitFor(pathname, 8000, durable ? 'stateless' : undefined);
    if (durable) sample.durableTail = await tail.waitFor(pathname, 8000, 'durableObject');
    report.samples.push(sample);
    console.log(JSON.stringify({ sample: i + 1, variant, status: sample.httpStatus, correct: sample.correct, outcome: sample.tail?.outcome, cpuTime: sample.tail?.cpuTime }));
    await delay(1000);
  }
  await delay(3000);
  for (const sample of report.samples) {
    sample.tail ||= tail.events.find(e => e.path === sample.path && (!durable || e.executionModel === 'stateless')) || null;
    if (durable) sample.durableTail ||= tail.events.find(e => e.path === sample.path && e.executionModel === 'durableObject') || null;
  }
  report.summary = summarizeFreeRuntime(report);
  report.passed = report.samples.length === count && report.summary.functionalPassed && report.summary.traceComplete;
} catch (e) { report.passed = false; report.error = e.name === 'AssertionError' ? e.message.slice(0, 180) : e.message; }
finally {
  if (tail) report.tailStatistics = { ...tail.stats };
  profile.lock(handle); identity?.backup.fill(0);
  report.cleanup.privateHandleLocked = true; report.cleanup.backupBufferCleared = true;
  try { await tail?.close(); report.cleanup.tailClosed = true; } catch (e) { report.cleanup.tailError = e.message; report.passed = false; }
  if (classCreated) {
    try {
      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify({ main_module: 'index.js', compatibility_date: '2025-06-04', bindings: [],
        migrations: { old_tag: 'pqc-runtime-v1', new_tag: 'pqc-runtime-cleanup', steps: [{ deleted_classes: ['FreePqcVerifier'] }] } })], { type: 'application/json' }));
      form.append('index.js', new Blob(['export default {fetch(){return new Response(null,{status:404})}}'], { type: 'application/javascript+module' }), 'index.js');
      await api(`/workers/scripts/${name}`, { method: 'PUT', body: form }); report.cleanup.durableClassDeleted = true;
    } catch (e) { report.cleanup.durableClassError = e.message; report.passed = false; }
  }
  if (attempted) {
    try {
      report.cleanup.workerDeleted = await deleteDiagnosticWorker(api, name);
      if (!report.cleanup.workerDeleted) report.passed = false;
    } catch (e) { report.cleanup.workerError = e.message; report.passed = false; }
  }
  report.cleanup.noDatabaseKvOrObjectsCreated = true;
  report.freeDeliveryAccepted = false;
  report.finishedAt = new Date().toISOString();
  await writeFile(values.report, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, samples: report.samples.length, error: report.error, cleanup: report.cleanup, report: values.report }));
  if (!report.passed) process.exitCode = 1;
}
