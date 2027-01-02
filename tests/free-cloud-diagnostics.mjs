// Explicit cloud-only diagnostic. Creates no accounts, database, KV or mail.
// Usage: node tests/free-cloud-diagnostics.mjs --account <id> --report <path>
import { readFile, writeFile } from 'node:fs/promises';
import { createHash, pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { cloudflareClient, tailWorker, verifyFreePlan, waitForDiagnosticReady, summarizeFreeRuntime, deleteDiagnosticWorker, cloudEvidenceIdentity } from '../scripts/lib/cloudflare-diagnostics.mjs';

const { values } = parseArgs({ options: { account: { type: 'string' }, report: { type: 'string' }, artifact: { type: 'string' }, samples: { type: 'string', default: '30' }, implementation: { type: 'string', default: 'current' } } });
if (!values.report) throw Error('An evidence output path is required');
if (!['current', 'native-sync', 'durable'].includes(values.implementation)) throw Error('Unsupported diagnostic implementation');
const durable = values.implementation === 'durable';
const count = Number(values.samples);
if (!Number.isSafeInteger(count) || count < 1 || count > 120) throw Error('Samples must be 1–120');
const api = await cloudflareClient(values.account);
const name = `epomail-free-probe-${randomUUID().slice(0, 8)}`;
const secret = randomBytes(32).toString('hex');
const password = randomBytes(32).toString('base64url'), salt = randomBytes(32).toString('hex');
const expected = pbkdf2Sync(password, salt, 210000, 32, 'sha256').toString('hex');
const wasm = await readFile('mail-worker/src/utils/pbkdf2-sha256.wasm');
const derive = await readFile('mail-worker/src/utils/pbkdf2-cooperative.js', 'utf8');
const report = { schema: 'epomail.free-cloud-diagnostics.v1', observedAt: new Date().toISOString(),
  ...await cloudEvidenceIdentity(values.artifact),
  scope: 'disposable-worker-current-password-implementation; not full mailbox acceptance',
  iterations: 210000, implementation: values.implementation, runtime: durable ? 'durable' : 'stateless', wasmSha256: createHash('sha256').update(wasm).digest('hex'), samples: [], cleanup: {} };
let tail, attempted = false, classCreated = false;
try {
  attempted = true;
  report.freePlan = await verifyFreePlan(api, name);
  const settings = await api('/workers/account-settings');
  report.accountSettings = { defaultUsageModel: settings.default_usage_model ?? null };
  try {
    const subscriptions = await api('/subscriptions');
    report.workersSubscriptions = subscriptions.filter(x => /worker/i.test(JSON.stringify(x.rate_plan || {})))
      .map(x => ({ id: x.rate_plan?.id, name: x.rate_plan?.public_name || x.rate_plan?.name }));
  } catch (e) { report.planReadError = e.message; }
  const metadata = { main_module: 'index.js', compatibility_date: '2025-06-04', compatibility_flags: ['nodejs_compat'],
    bindings: [{ type: 'secret_text', name: 'PROBE_TOKEN', text: secret },
      ...(durable ? [{ type: 'durable_object_namespace', name: 'PASSWORD_RUNTIME', class_name: 'FreePasswordRuntime' }] : [])],
    ...(durable ? { migrations: { new_tag: 'password-runtime-v1', steps: [{ new_sqlite_classes: ['FreePasswordRuntime'] }] } } : {}) };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  const native = values.implementation === 'native-sync';
  form.append('index.js', new Blob([`${native ? "import {pbkdf2Sync} from 'node:crypto';" : "import {pbkdf2Sha256Cooperative} from './derive.js';"}
    ${durable ? "import {DurableObject} from 'cloudflare:workers';" : ''}
    const encode=new TextEncoder();
    const derivation={async fetch(request,env){
      if(request.headers.get('x-probe-token')!==env.PROBE_TOKEN)return new Response(null,{status:404});
      if(new URL(request.url).pathname==='/ready')return Response.json({ready:true});
      const input=await request.json();
      let bytes;try{bytes=${native ? "pbkdf2Sync(input.password,input.salt,210000,32,'sha256')" : 'await pbkdf2Sha256Cooperative(encode.encode(input.password),encode.encode(input.salt),210000)'};}
      catch(error){return Response.json({diagnostic:error.name==='NotSupportedError'?'NATIVE_ITERATION_LIMIT':'DERIVATION_FAILED'},{status:500});}
      return Response.json({hash:Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')},{headers:{'cache-control':'no-store'}});
    }};
    ${durable ? `export class FreePasswordRuntime extends DurableObject{async fetch(r){return derivation.fetch(r,this.env)}}
      export default{async fetch(r,e){if(r.headers.get('x-probe-token')!==e.PROBE_TOKEN)return new Response(null,{status:404});return e.PASSWORD_RUNTIME.get(e.PASSWORD_RUNTIME.idFromName('password-v1')).fetch(r)}};` : 'export default derivation;'}
    `], { type: 'application/javascript+module' }), 'index.js');
  form.append('derive.js', new Blob([derive], { type: 'application/javascript+module' }), 'derive.js');
  form.append('pbkdf2-sha256.wasm', new Blob([wasm], { type: 'application/wasm' }), 'pbkdf2-sha256.wasm');
  attempted = true;
  const uploaded = await api(`/workers/scripts/${name}`, { method: 'PUT', body: form });
  classCreated = durable;
  report.worker = name; report.versionId = uploaded.version?.id || null;
  await api(`/workers/scripts/${name}/subdomain`, { method: 'POST', body: { enabled: true, previews_enabled: false } });
  const { subdomain } = await api('/workers/subdomain');
  const origin = `https://${name}.${subdomain}.workers.dev`;
  tail = await tailWorker(api, name);
  report.readiness = await waitForDiagnosticReady(origin, secret, tail);
  if (!report.readiness.ready) throw Error('Disposable worker did not become ready with execution logs');
  for (let i = 0; i < count; i++) {
    // Cloudflare redacts UUID path segments. A nonsecret ordinal keeps the
    // execution log correlatable without logging request headers or payloads.
    const pathname = '/derive/sample' + String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26), start = Date.now();
    const sample = { index: i + 1, path: pathname };
    try {
      const r = await fetch(origin + pathname, { method: 'POST', headers: { 'x-probe-token': secret, 'x-epomail-probe-sample': pathname.split('/').at(-1), 'content-type': 'application/json' },
        body: JSON.stringify({ password, salt }), signal: AbortSignal.timeout(30000) });
      const body = await r.text();
      let j; try { j = JSON.parse(body); } catch {}
      Object.assign(sample, { httpStatus: r.status, networkMs: Date.now() - start, correct: j?.hash === expected,
        ray: r.headers.get('cf-ray'), diagnostic: j?.diagnostic || null, edgeErrorCode: /error\s*(?:code[: ]\s*)?(\d{4})/i.exec(body)?.[1] || null });
    } catch (e) { sample.networkError = e.name; sample.correct = false; }
    sample.tail = await tail.waitFor(pathname, 8000, durable ? 'stateless' : undefined);
    if (durable) sample.durableTail = await tail.waitFor(pathname, 8000, 'durableObject');
    report.samples.push(sample);
    console.log(JSON.stringify({ sample: sample.index, status: sample.httpStatus, correct: sample.correct, outcome: sample.tail?.outcome, cpuTime: sample.tail?.cpuTime }));
    await delay(1000);
  }
  await delay(3000);
  for (const sample of report.samples) {
    sample.tail ||= tail.events.find(e => e.path === sample.path && (!durable || e.executionModel === 'stateless')) || null;
    if (durable) sample.durableTail ||= tail.events.find(e => e.path === sample.path && e.executionModel === 'durableObject') || null;
  }
  report.summary = summarizeFreeRuntime(report);
  report.passed = report.samples.length === count && report.summary.functionalPassed && report.summary.traceComplete;
} catch (e) { report.passed = false; report.error = e.message; }
finally {
  if (tail) report.tailStatistics = { ...tail.stats };
  try { await tail?.close(); report.cleanup.tailClosed = true; } catch (e) { report.cleanup.tailError = e.message; report.passed = false; }
  if (classCreated) {
    try {
      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify({ main_module: 'index.js', compatibility_date: '2025-06-04', bindings: [],
        migrations: { old_tag: 'password-runtime-v1', new_tag: 'password-runtime-cleanup', steps: [{ deleted_classes: ['FreePasswordRuntime'] }] } })], { type: 'application/json' }));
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
