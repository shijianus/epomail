import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { stagingFixtureMailIds as fixtureIds } from '../scripts/lib/staging-fixtures.mjs';
// Explicit operator invocation only. The credential directory is outside the
// checkout; credentials never appear in arguments or the evidence JSON.
const directory = process.env.EPOMAIL_STAGING_CREDENTIAL_DIR;
if (!directory || !path.isAbsolute(directory)) throw Error('An absolute EPOMAIL_STAGING_CREDENTIAL_DIR is required');
const reportPath = process.env.EPOMAIL_STAGING_REPORT;
if (!reportPath) throw Error('EPOMAIL_STAGING_REPORT is required');
const access = JSON.parse(readFileSync(path.join(directory, 'staging-access.json'), 'utf8'));
const account = JSON.parse(readFileSync(path.join(directory, 'staging-account.json'), 'utf8'));
const secrets = JSON.parse(readFileSync(path.join(directory, 'staging-secrets.json'), 'utf8'));
const resources = JSON.parse(readFileSync(path.join(directory, 'resources.json'), 'utf8'));
const config = readFileSync(path.join(process.env.APPDATA, 'xdg.config/.wrangler/config/default.toml'), 'utf8');
const bearer = config.match(/^oauth_token\s*=\s*"([^"]+)"/m)?.[1];
const [sourceSha, versionId, deploymentId] = process.argv.slice(2);
if (!/^[a-f0-9]{40}$/.test(sourceSha ?? '') || !versionId || !deploymentId) throw Error('Expected source SHA, Version and Deployment IDs');
const origin = 'https://epomail-staging.epocanvas.workers.dev';
assert.equal(account.origin, origin);
assert.equal(access.origin, origin);
assert.match(resources.database.name, /^epomail-staging-/);
assert.match(resources.database.uuid, /^[a-f0-9-]{36}$/);
assert.match(resources.kv.id, /^[a-f0-9]{32}$/);
const report = { schema: 'epomail.pqc.live-acceptance.v1', observedAt: new Date().toISOString(),
  sourceSha, versionId, deploymentId, origin, checks: [], cleanup: {}, scope: 'staging-functional-only' };
const accessHeaders = { 'CF-Access-Client-Id': access.clientId, 'CF-Access-Client-Secret': access.clientSecret };
let token;
const subject = `PQC-audit-${randomUUID()}`;
const requestKey = randomUUID();
const objectKeys = new Set();
async function cf(route, body) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${access.account}/${route}`, {
    method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000)
  });
  const j = await r.json();
  assert.ok(r.ok && j.success, `Cloudflare ${route.split('/').slice(0, 2).join('/')}: HTTP ${r.status}`);
  return j.result;
}
async function sql(statement, params = []) {
  return (await cf(`d1/database/${resources.database.uuid}/query`, { sql: statement, params }))[0].results;
}
function passed(id, details = {}) { report.checks.push({ id, status: 'PASS', ...details }); }
async function request(route, { method = 'GET', body, auth = true, headers = {}, timeoutMs = 30000 } = {}) {
  const r = await fetch(origin + route, { method, redirect: 'manual',
    headers: { ...accessHeaders, ...(auth && token ? { token } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs)
  });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch {}
  return { response: r, status: r.status, text, json };
}
function data(result, label) {
  assert.equal(result.status, 200, `${label}: HTTP ${result.status}`);
  assert.equal(result.json?.code, 200, `${label}: application ${result.json?.code}`);
  return result.json.data;
}
async function assertDeployment() {
  const j = await cf('workers/scripts/epomail-staging/deployments');
  const latest = j.deployments[0];
  assert.equal(latest.id, deploymentId);
  assert.deepEqual(latest.versions.map(x => [x.version_id, x.percentage]), [[versionId, 100]]);
  const settings = await cf('workers/scripts/epomail-staging/settings');
  for (const name of ['USER_DB', 'MAIL_DB', 'db']) {
    const binding = settings.bindings.filter(item => item.type === 'd1' && item.name === name);
    assert.equal(binding.length, 1); assert.equal(binding[0].id, resources.database.uuid);
  }
  const kv = settings.bindings.filter(item => item.type === 'kv_namespace' && item.name === 'kv');
  assert.equal(kv.length, 1); assert.equal(kv[0].namespace_id, resources.kv.id);
  const route = await cf('workers/scripts/epomail-staging/subdomain');
  assert.equal(route.previews_enabled, false, 'Staging preview hostnames must be disabled');
}
try {
  await assertDeployment(); passed('DEPLOY-BEFORE');
  const identity = await request('/api/version', { auth: false });
  assert.equal(identity.status, 200); assert.equal(identity.json?.sha, sourceSha);
  assert.equal(identity.json?.versionId, versionId); passed('EXACT-RUNTIME-SOURCE-IDENTITY');
  const anonymous = await fetch(origin + '/login/', { redirect: 'manual', signal: AbortSignal.timeout(20000) });
  assert.ok([302, 401, 403].includes(anonymous.status));
  passed('ACCESS-ANONYMOUS-DENIED', { httpStatus: anonymous.status });
  const html = await request('/login/', { auth: false });
  assert.equal(html.status, 200); assert.match(html.text, /id="root"/);
  const script = html.text.match(/src="([^"<>]+\.js)"/)?.[1];
  assert.ok(script && script.startsWith('/login/assets/'));
  const asset = await request(script, { auth: false });
  assert.equal(asset.status, 200); assert.match(asset.response.headers.get('content-type'), /javascript/);
  passed('LOGIN-AND-REAL-JS', { bytes: Buffer.byteLength(asset.text) });
  // Schema maintenance is separately budgeted and measured, not a user API
  // latency test. Ordinary requests retain their original 30-second deadline.
  const migrationStarted = Date.now();
  const init = await request('/api/init', { method: 'POST', auth: false, timeoutMs: 120000, headers: { 'x-init-secret': account.initSecret } });
  assert.equal(init.status, 200); assert.match(init.text, /success/i);
  const repeat = await request('/api/init', { method: 'POST', auth: false, timeoutMs: 120000, headers: { 'x-init-secret': account.initSecret } });
  assert.equal(repeat.status, 200);
  const roles = await sql('SELECT role_code FROM role ORDER BY role_code');
  assert.deepEqual(roles.map(x => x.role_code), ['master', 'moderator', 'user_base', 'user_lv0', 'user_lv1', 'visitor']);
  const counts = await sql('SELECT COUNT(*) AS total FROM user'); assert.equal(counts[0].total, 1);
  passed('REAL-INIT-AND-IDEMPOTENCY', { standardRoles: 6, users: 1, maintenanceElapsedMs: Date.now() - migrationStarted,
    maintenanceDeadlinePerRequestMs: 120000, coldStart: false });
  const login = data(await request('/api/login', { method: 'POST', auth: false, body: { email: account.email, password: account.password } }), 'login');
  assert.ok(login.token && !login.mfaRequired && !login.isRestricted); token = login.token;
  passed('REAL-ADMIN-LOGIN');
  const denied = await request('/api/my/transport-security', { auth: false });
  assert.equal(denied.status, 401); passed('APPLICATION-AUTH-REQUIRED');
  const observation = await request('/api/my/transport-security');
  const transport = data(observation, 'transport');
  assert.equal(transport.scope, 'client_edge'); assert.ok(['unknown', 'classical', 'hybrid'].includes(transport.state));
  assert.equal(observation.response.headers.get('cache-control'), 'private, no-store');
  assert.ok(Math.abs(Date.now() - new Date(transport.observedAt).getTime()) < 30000);
  passed('REAL-EDGE-TRANSPORT', { observation: transport, cfRay: observation.response.headers.get('cf-ray') });
  const accounts = data(await request('/api/account/list'), 'accounts');
  const rows = Array.isArray(accounts) ? accounts : accounts.list;
  assert.ok(rows.length > 0);
  data(await request('/api/email/list?size=10&type=0'), 'mailbox');
  data(await request('/api/email/sidebarStats'), 'sidebar'); passed('REAL-MAILBOX-READ');
  const bytes = Buffer.from('PQC staging functional attachment ' + subject, 'utf8');
  const mail = { accountId: rows[0].accountId, receiveEmail: [account.email], subject, content: '<p>Staging audit fixture</p>',
    text: 'Staging audit fixture', sendType: 0, idempotencyKey: requestKey, attachments: [{ filename: 'audit.txt',
      type: 'text/plain', content: `data:text/plain;base64,${bytes.toString('base64')}` }] };
  const first = data(await request('/api/email/send', { method: 'POST', body: mail }), 'send');
  const replay = data(await request('/api/email/send', { method: 'POST', body: mail }), 'replay');
  assert.equal(first[0].emailId, replay[0].emailId);
  const delivered = data(await request('/api/email/list?size=100&type=0'), 'inbox').list.filter(x => x.subject === subject);
  assert.equal(delivered.length, 1);
  const attachments = data(await request(`/api/email/attList?emailId=${delivered[0].emailId}`), 'attachments');
  assert.equal(attachments.length, 1); const key = attachments[0].key; objectKeys.add(key);
  const signed = data(await request('/api/oss-url/batch', { method: 'POST', body: { keys: [key] } }), 'signed download');
  assert.ok(signed.urls[key]?.startsWith('/oss/'));
  const download = await fetch(origin + signed.urls[key], { headers: accessHeaders, redirect: 'manual', signal: AbortSignal.timeout(30000) });
  assert.equal(download.status, 200);
  const hash = b => createHash('sha256').update(b).digest('hex');
  assert.equal(hash(Buffer.from(await download.arrayBuffer())), hash(bytes));
  passed('REAL-INTERNAL-MAIL-REPLAY-AND-ATTACHMENT', { duplicateDeliveries: 0, bytes: bytes.length, sha256: hash(bytes), backend: 'kv', format: 'legacy-compatible' });
  const scheduled = await request('/api/scheduled?cron=0%2016%20*%20*%20*', { method: 'POST', auth: false, headers: { 'x-scheduled-secret': secrets.scheduled_secret } });
  assert.equal(scheduled.status, 200); assert.equal(scheduled.json?.success, true);
  passed('HTTP-NIGHTLY-MAINTENANCE', { actualCron: false });
  await assertDeployment(); passed('DEPLOY-AFTER');
} catch (error) {
  report.failure = { name: error.name, code: 'STAGING_ACCEPTANCE_FAILED' };
  process.exitCode = 1;
} finally {
  const errors = [];
  try {
    if (token) {
      const ids = await sql(fixtureIds, [requestKey]);
      const storedKeys = await sql(`SELECT key FROM attachments WHERE email_id IN (${fixtureIds})`, [requestKey]);
      for (const row of storedKeys) objectKeys.add(row.key);
      if (ids.length) data(await request(`/api/email/delete?emailIds=${ids.map(x => x.email_id).join(',')}&physical=true`, { method: 'DELETE' }), 'fixture physical deletion');
      const residual = await sql(`SELECT COUNT(*) AS total FROM email WHERE email_id IN (${fixtureIds})`, [requestKey]);
      assert.equal(residual[0].total, 0);
      // Permanent deletion commits a durable outbox; object removal is a
      // separate scheduled operation. Drive that real path before asserting
      // absence, without deleting a shared KV object directly from this test.
      const drain = await request('/api/scheduled?cron=*%2F5%20*%20*%20*%20*', { method: 'POST', auth: false,
        headers: { 'x-scheduled-secret': secrets.scheduled_secret } });
      assert.equal(drain.status, 200); assert.equal(drain.json?.success, true);
      for (const key of objectKeys) {
        const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${access.account}/storage/kv/namespaces/${resources.kv.id}/values/${encodeURIComponent(key)}`, {
          headers: { Authorization: `Bearer ${bearer}` }, signal: AbortSignal.timeout(30000)
        });
        assert.equal(r.status, 404, 'fixture object physically deleted');
      }
      report.cleanup.testMailAndObjectsRemoved = true;
      await sql('DELETE FROM mail_local_delivery WHERE task_id IN (SELECT task_id FROM mail_outbound_task WHERE idempotency_key = ?)', [requestKey]);
      await sql('DELETE FROM mail_outbound_task WHERE idempotency_key = ?', [requestKey]);
      const tasks = await sql('SELECT COUNT(*) AS total FROM mail_outbound_task WHERE idempotency_key = ?', [requestKey]);
      assert.equal(tasks[0].total, 0);
      report.cleanup.testPayloadAndReceiptsRemoved = true;
    }
  } catch { errors.push('FIXTURE_CLEANUP_FAILED'); }
  try {
    if (token) {
      data(await request('/api/logout', { method: 'DELETE' }), 'logout');
      assert.equal((await request('/api/email/list?size=1&type=0')).status, 401);
      report.cleanup.sessionRevoked = true;
    }
  } catch { errors.push('SESSION_REVOCATION_FAILED'); }
  if (errors.length) { report.cleanup.errors = errors; process.exitCode = 1; }
  report.passed = !report.failure && !errors.length;
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, failure: report.failure,
    cleanup: report.cleanup, evidence: reportPath }));
}
