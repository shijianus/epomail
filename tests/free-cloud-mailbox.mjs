// Opt-in deployment of the actual dry-run API bundle into an isolated D1/KV.
// No production binding, provider, cron, route, asset or subscription is changed.
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { cloudflareClient, tailWorker, verifyFreePlan, waitForDiagnosticReady, summarizeFreeRuntime, deleteDiagnosticWorker, cloudEvidenceIdentity } from '../scripts/lib/cloudflare-diagnostics.mjs';
import { verifyCloudMailboxArtifact } from '../scripts/lib/cloud-mailbox-artifact.mjs';

const { values } = parseArgs({ options: { account: { type: 'string' }, report: { type: 'string' }, artifact: { type: 'string' }, bundle: { type: 'string' }, entry: { type: 'string', default: 'index.js' }, runtime: { type: 'string', default: 'stateless' }, logins: { type: 'string', default: '10' } } });
if (!values.report || !values.bundle) throw Error('--bundle and --report are required');
if (!['stateless', 'durable'].includes(values.runtime)) throw Error('Invalid runtime');
const durable = values.runtime === 'durable', loginCount = Number(values.logins);
if (values.entry !== (durable ? 'free-runtime.js' : 'index.js')) throw Error('Entry must match the selected execution runtime');
if (!Number.isSafeInteger(loginCount) || loginCount < 10 || loginCount > 120) throw Error('Logins must be 10–120');
const api = await cloudflareClient(values.account);
const name = `epomail-free-probe-${randomUUID().slice(0, 8)}`;
const secret = () => randomBytes(32).toString('base64url');
const probeToken = secret(), password = secret(), initSecret = secret();
const report = { schema: 'epomail.free-cloud-mailbox.v1', observedAt: new Date().toISOString(),
  ...await cloudEvidenceIdentity(values.artifact),
  scope: 'actual-candidate-API-bundle-with-disposable-cloud-D1-and-KV; no cloud UI or encrypted-mail product acceptance',
  runtime: values.runtime, checks: [], samples: [], cleanup: {}, freeDeliveryAccepted: false };
let database, namespace, tail, attempted = false, origin, session, classCreated = false;
const bindings = [
  ...Object.entries({ PROBE_TOKEN: probeToken, jwt_secret: secret(), init_secret: initSecret, admin_initial_password: password,
    totp_enc_key: randomBytes(32).toString('base64'), email_enc_key: randomBytes(32).toString('base64') }).map(([name, text]) => ({ type: 'secret_text', name, text })),
  ...Object.entries({ ENVIRONMENT: 'staging', admin: 'admin@example.com', ALLOW_URL_INIT: 'false', EMAIL_OUTBOUND_ENABLED: 'false',
    PERSONAL_FORWARDING_ENABLED: 'false', TRANSPORT_INFO_ENABLED: 'false', ENABLE_PAT_ISSUANCE: 'false' }).map(([name, text]) => ({ type: 'plain_text', name, text })),
  { type: 'json', name: 'domain', json: ['example.com'] }, { type: 'version_metadata', name: 'CF_VERSION_METADATA' }
];
const passed = id => report.checks.push({ id, status: 'PASS' });
async function query(sql, params = []) { return (await api(`/d1/database/${database.uuid}/query`, { method: 'POST', body: { sql, params } }))[0].results; }
async function request(route, { method = 'GET', body, headers = {}, timeout = 30000 } = {}) {
  const sampleId = 'sample' + String.fromCharCode(97 + Math.floor(report.samples.length / 26), 97 + report.samples.length % 26);
  const started = Date.now(), url = new URL(route, origin); url.searchParams.set('probe', sampleId);
  const sample = { index: report.samples.length + 1, path: url.pathname, sampleId };
  try {
    const r = await fetch(url, { method, headers: { 'x-probe-token': probeToken, 'x-epomail-probe-sample': sampleId, ...(session ? { token: session } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout) });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch {}
    Object.assign(sample, { httpStatus: r.status, networkMs: Date.now() - started, correct: r.status === 200,
      edgeErrorCode: /error\s*(?:code[: ]\s*)?(\d{4})/i.exec(text)?.[1] || null, ray: r.headers.get('cf-ray') });
    return { status: r.status, text, json, sample };
  } catch (e) { sample.networkError = e.name; sample.correct = false; throw Error(`Cloud request failed: ${e.name}`); }
  finally { report.samples.push(sample); }
}
function data(result) {
  assert.equal(result.status, 200, `API ${result.sample.path} HTTP status`);
  assert.equal(result.json?.code, 200, `API ${result.sample.path} application status`);
  return result.json.data;
}
try {
  if (!['index.js', 'free-runtime.js'].includes(values.entry)) throw Error('Unexpected candidate entry');
  const script = await readFile(path.join(values.bundle, values.entry));
  const modules = (await readdir(values.bundle)).filter(x => x.endsWith('.wasm'));
  assert.equal(modules.length, 1, 'Expected the reviewed password module');
  const wasm = await readFile(path.join(values.bundle, modules[0]));
  assert.equal(createHash('sha256').update(wasm).digest('hex'), createHash('sha256').update(await readFile('mail-worker/src/utils/pbkdf2-sha256.wasm')).digest('hex'));
  report.bundle = { sha256: createHash('sha256').update(script).digest('hex'), bytes: script.length,
    wasmSha256: createHash('sha256').update(wasm).digest('hex') };
  if (values.artifact) report.artifactBinding = verifyCloudMailboxArtifact(values.artifact, {
    sourceSha: report.sourceSha, sourceDirty: report.sourceDirty, entry: values.entry, script, wasmName: modules[0], wasm
  });
  attempted = true; report.freePlan = await verifyFreePlan(api, name);
  database = await api('/d1/database', { method: 'POST', body: { name } });
  namespace = await api('/storage/kv/namespaces', { method: 'POST', body: { title: name } });
  bindings.push(...['USER_DB', 'MAIL_DB', 'db'].map(name => ({ type: 'd1', name, id: database.uuid })), { type: 'kv_namespace', name: 'kv', namespace_id: namespace.id });
  const form = new FormData();
  if (durable) bindings.push({ type: 'durable_object_namespace', name: 'FREE_MAIL_RUNTIME', class_name: 'FreeMailRuntime' });
  form.append('metadata', new Blob([JSON.stringify({ main_module: 'index.js', compatibility_date: '2025-06-04', compatibility_flags: ['nodejs_compat'], bindings,
    ...(durable ? { migrations: { new_tag: 'free-runtime-v1', steps: [{ new_sqlite_classes: ['FreeMailRuntime'] }] } } : {}) })], { type: 'application/json' }));
  form.append('index.js', new Blob([`import worker from './app.js';${durable ? "export {FreeMailRuntime} from './app.js';" : ''}export default {async fetch(r,e,c){if(r.headers.get('x-probe-token')!==e.PROBE_TOKEN)return new Response(null,{status:404});if(new URL(r.url).pathname==='/ready')return Response.json(${durable ? "await e.FREE_MAIL_RUNTIME.get(e.FREE_MAIL_RUNTIME.idFromName('mail-api-v1')).ready()" : '{ready:true}'});return worker.fetch(r,e,c)}};`], { type: 'application/javascript+module' }), 'index.js');
  form.append('app.js', new Blob([script], { type: 'application/javascript+module' }), 'app.js');
  form.append(modules[0], new Blob([wasm], { type: 'application/wasm' }), modules[0]);
  await api(`/workers/scripts/${name}`, { method: 'PUT', body: form });
  classCreated = durable;
  report.worker = name;
  console.log(JSON.stringify({ phase: 'deployed', worker: name, runtime: values.runtime }));
  await api(`/workers/scripts/${name}/subdomain`, { method: 'POST', body: { enabled: true, previews_enabled: false } });
  const { subdomain } = await api('/workers/subdomain'); origin = `https://${name}.${subdomain}.workers.dev`;
  tail = await tailWorker(api, name);
  report.readiness = await waitForDiagnosticReady(origin, probeToken, tail);
  assert.ok(report.readiness.ready, 'Disposable candidate readiness');
  console.log(JSON.stringify({ phase: 'ready' }));
  for (let i = 0; i < 2; i++) {
    const init = await request('/api/init', { method: 'POST', headers: { 'x-init-secret': initSecret }, timeout: 120000 });
    assert.equal(init.status, 200, 'Cold/idempotent initialization HTTP'); assert.equal(init.text, 'success');
    passed(i === 0 ? 'CLOUD-COLD-INIT' : 'CLOUD-IDEMPOTENT-INIT');
    console.log(JSON.stringify({ phase: i === 0 ? 'cold-init' : 'repeat-init', status: init.status }));
  }
  assert.deepEqual((await query('SELECT role_code FROM role ORDER BY role_code')).map(x => x.role_code), ['master', 'moderator', 'user_base', 'user_lv0', 'user_lv1', 'visitor']);
  assert.equal((await query('SELECT COUNT(*) AS n FROM user'))[0].n, 1);
  assert.equal((await query("SELECT password LIKE 'pbkdf2:210000:%' AS contract FROM user"))[0].contract, 1);
  passed('SIX-ROLES-ONE-OWNER-210000-CONTRACT');
  for (let i = 0; i < loginCount; i++) {
    const login = data(await request('/api/login', { method: 'POST', body: { email: 'admin@example.com', password } }));
    assert.ok(login.token && !login.mfaRequired); session = login.token;
    data(await request('/api/email/list?size=10&type=0'));
    if (i < loginCount - 1) { data(await request('/api/logout', { method: 'DELETE' })); session = null; }
  }
  passed('TEN-REAL-PASSWORD-LOGINS-AND-MAILBOX-READS');
  const accounts = data(await request('/api/account/list')); const rows = Array.isArray(accounts) ? accounts : accounts.list;
  assert.ok(rows.length > 0);
  data(await request('/api/email/sidebarStats')); data(await request('/api/setting/websiteConfig'));
  const key = randomUUID(), subject = `Disposable-${randomUUID()}`;
  const mail = { accountId: rows[0].accountId, receiveEmail: ['admin@example.com'], subject, content: '<p>Disposable cloud regression</p>',
    text: 'Disposable cloud regression', sendType: 0, idempotencyKey: key };
  const first = data(await request('/api/email/send', { method: 'POST', body: mail }));
  const replay = data(await request('/api/email/send', { method: 'POST', body: mail }));
  assert.equal(first[0].emailId, replay[0].emailId);
  const inbox = data(await request('/api/email/list?size=100&type=0'));
  assert.equal(inbox.list.filter(x => x.subject === subject).length, 1);
  passed('INTERNAL-DELIVERY-REPLAY-NO-DUPLICATE');
  await delay(5000);
  for (const sample of report.samples) {
    sample.tail = tail.events.find(e => e.sampleId === sample.sampleId && (!durable || e.executionModel === 'stateless')) || null;
    if (durable) sample.durableTail = tail.events.find(e => e.sampleId === sample.sampleId && e.executionModel === 'durableObject') || null;
  }
  report.summary = summarizeFreeRuntime(report);
  report.passed = report.summary.functionalPassed && report.summary.traceComplete;
} catch (e) { report.passed = false; report.error = e.name === 'AssertionError' ? e.message.split('\n')[0] : e.message; }
finally {
  if (tail) {
    await delay(5000);
    for (const sample of report.samples) {
      sample.tail ||= tail.events.find(e => e.sampleId === sample.sampleId && (!durable || e.executionModel === 'stateless')) || null;
      if (durable) sample.durableTail ||= tail.events.find(e => e.sampleId === sample.sampleId && e.executionModel === 'durableObject') || null;
    }
    report.summary = summarizeFreeRuntime(report);
    report.executionFailures = tail.events.filter(e => e.outcome !== 'ok');
    report.tailStatistics = { ...tail.stats };
  }
  try { await tail?.close(); report.cleanup.tailClosed = true; } catch (e) { report.cleanup.tailError = e.message; report.passed = false; }
  if (classCreated) {
    try {
      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify({ main_module: 'index.js', compatibility_date: '2025-06-04', bindings: [],
        migrations: { old_tag: 'free-runtime-v1', new_tag: 'free-runtime-cleanup', steps: [{ deleted_classes: ['FreeMailRuntime'] }] } })], { type: 'application/json' }));
      form.append('index.js', new Blob(['export default {fetch(){return new Response(null,{status:404})}}'], { type: 'application/javascript+module' }), 'index.js');
      await api(`/workers/scripts/${name}`, { method: 'PUT', body: form });
      report.cleanup.durableClassDeleted = true;
    } catch (e) { report.cleanup.durableClassError = e.message; report.passed = false; }
  }
  // Delete only IDs returned by this run's create calls; never discover or
  // delete resources by substring or touch the existing staging environment.
  for (const [label, route] of [
    ...(attempted ? [['worker', `/workers/scripts/${name}`]] : []),
    ...(namespace ? [['kv', `/storage/kv/namespaces/${namespace.id}`]] : []),
    ...(database ? [['database', `/d1/database/${database.uuid}`]] : [])
  ]) {
    try {
      if (label === 'worker') report.cleanup.workerDeleted = await deleteDiagnosticWorker(api, name);
      else await api(route, { method: 'DELETE', allow404: true });
      if (label === 'database') report.cleanup.databaseDeleted = await api(route, { allow404: true }) === null;
      if (label === 'kv') report.cleanup.kvDeleted = !(await api('/storage/kv/namespaces')).some(x => x.id === namespace.id);
      if (!report.cleanup[label + 'Deleted']) report.passed = false;
    } catch (e) { report.cleanup[label + 'Error'] = e.message; report.passed = false; }
  }
  report.finishedAt = new Date().toISOString();
  await writeFile(values.report, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, error: report.error, summary: report.summary, cleanup: report.cleanup, report: values.report }));
  if (!report.passed) process.exitCode = 1;
}
