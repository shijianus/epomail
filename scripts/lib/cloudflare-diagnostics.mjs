import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export async function cloudEvidenceIdentity(artifactPath) {
  const sourceSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const sourceDirty = Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim());
  if (!/^[0-9a-f]{40}$/.test(sourceSha)) throw Error('A source commit is required');
  return { sourceSha, sourceDirty, ...(artifactPath ? {
    artifactSha256: createHash('sha256').update(await readFile(artifactPath)).digest('hex')
  } : {}) };
}

// Read existing authorization into memory only. Never serialize requests,
// response headers, WebSocket URLs, or the resulting authorization material.
export async function cloudflareClient(accountId) {
  if (!/^[a-f0-9]{32}$/.test(accountId || '')) throw Error('A Cloudflare account ID is required');
  let token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token && process.env.APPDATA) {
    const config = await readFile(path.join(process.env.APPDATA, 'xdg.config/.wrangler/config/default.toml'), 'utf8');
    token = config.match(/^oauth_token\s*=\s*"([^"]+)"/m)?.[1];
  }
  if (!token) throw Error('Existing Cloudflare authorization is unavailable');
  return async (route, { method = 'GET', body, allow404 = false } = {}) => {
    if (!route.startsWith('/') || route.includes('://')) throw Error('Expected an account-relative API path');
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}${route}`, {
      method, headers: { Authorization: `Bearer ${token}`, ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }) },
      body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60000)
    });
    if (allow404 && response.status === 404) return null;
    const result = await response.json();
    if (!response.ok || !result.success) {
      const error = new Error(`Cloudflare API HTTP ${response.status}; codes ${(result.errors || []).map(x => x.code).join(',')}`);
      error.status = response.status;
      error.codes = (result.errors || []).map(x => x.code);
      throw error;
    }
    return result.result;
  };
}

// A limit-setting validation is rejected by Free with a specific platform
// error. This operation never changes a subscription or requests an upgrade.
// If accepted (a paid account), the caller must delete the disposable worker.
export async function verifyFreePlan(api, name) {
  if (!/^epomail-(?:free-probe|pqc-probe)-[a-f0-9-]+$/.test(name)) throw Error('Expected a disposable worker name');
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({ main_module: 'index.js', compatibility_date: '2025-06-04',
    limits: { cpu_ms: 30000 } })], { type: 'application/json' }));
  form.append('index.js', new Blob(['export default {fetch(){return new Response(null,{status:404})}}'], { type: 'application/javascript+module' }), 'index.js');
  try { await api(`/workers/scripts/${name}`, { method: 'PUT', body: form }); }
  catch (error) {
    if (error.status === 400 && error.codes?.includes(100328)) return { confirmed: true, source: 'Cloudflare CPU-limit validation', httpStatus: 400, code: 100328, subscriptionChanged: false };
    throw error;
  }
  throw Error('CPU limit accepted: this account is not confirmed Free; refusing a Free acceptance claim');
}

export function sanitizeTailEvent(raw) {
  let url;
  try { url = new URL(raw.event?.request?.url); } catch { return null; }
  const headerId = Object.entries(raw.event?.request?.headers || {}).find(([key]) => key.toLowerCase() === 'x-epomail-probe-sample')?.[1];
  const sampleId = /^sample[a-z]{2}$/.test(headerId || '') ? headerId : url.searchParams.get('probe');
  const pathname = /^\/(derive|verify|native)\/REDACTED$/.test(url.pathname) && /^sample[a-z]{2}$/.test(sampleId || '')
    ? url.pathname.replace('REDACTED', sampleId) : url.pathname;
  const diagnostic = /^\/(?:ready|derive|verify|native)(?:\/[a-z0-9-]{1,48})?$/.test(pathname);
  const application = new Set(['/api/init', '/api/login', '/api/logout', '/api/account/list', '/api/email/send', '/api/email/list', '/api/email/attList', '/api/email/sidebarStats', '/api/setting/websiteConfig']);
  if (!diagnostic && !application.has(pathname)) return null;
  return { path: pathname, ...(sampleId && /^sample[a-z]{2}$/.test(sampleId) ? { sampleId } : {}),
    executionModel: ['stateless', 'durableObject'].includes(raw.executionModel) ? raw.executionModel : null,
    entrypoint: ['FreeMailRuntime', 'FreePqcVerifier', 'FreePasswordRuntime', 'DerivationProbe'].includes(raw.entrypoint) ? raw.entrypoint : null,
    eventTimestamp: raw.eventTimestamp, outcome: raw.outcome, scriptVersion: raw.scriptVersion?.id || null,
    status: raw.event?.response?.status ?? null,
    cpuTime: Number.isFinite(raw.cpuTime) ? raw.cpuTime : null,
    wallTime: Number.isFinite(raw.wallTime) ? raw.wallTime : null,
    exceptions: (raw.exceptions || []).map(e => ({ name: typeof e.name === 'string' && /^[a-zA-Z]{1,64}$/.test(e.name) ? e.name : 'Error',
      category: /Cannot perform I\/O on behalf/.test(String(e.message)) ? 'CROSS_REQUEST_IO'
        : /Cannot read propert/.test(String(e.message)) ? 'UNDEFINED_PROPERTY'
        : /not a function/.test(String(e.message)) ? 'NOT_CALLABLE'
        : /Durable Object|DurableObject/.test(String(e.message)) ? 'DURABLE_OBJECT_ERROR' : 'WITHHELD',
      resourceSignal: /CPU|memory|limit|resource/i.test(String(e.message)) })) };
}

export function summarizeCloudSamples(samples, freeConfirmed, cpuBudgetMs = 10) {
  const cpu = samples.map(x => x.tail?.cpuTime).filter(Number.isFinite).sort((a, b) => a - b);
  const percentile = n => cpu.length ? cpu[Math.ceil(cpu.length * n) - 1] : null;
  const functionalPassed = samples.length > 0 && samples.every(x => x.correct === true);
  const traceComplete = samples.length > 0 && samples.every(x => x.tail?.outcome === 'ok');
  return { samples: samples.length, functionalPassed, traceComplete,
    http5xx: samples.filter(x => x.httpStatus >= 500).length,
    networkFailures: samples.filter(x => x.networkError).length,
    cpuSamples: cpu.length, cpuP50Ms: percentile(0.5), cpuP95Ms: percentile(0.95), cpuMaxMs: cpu.at(-1) ?? null,
    freeCpuBudgetMs: cpuBudgetMs,
    freeCpuBudgetPassed: freeConfirmed === true && traceComplete && cpu.length === samples.length && cpu.every(n => n >= 0 && n <= cpuBudgetMs),
    fullProductAcceptance: false };
}

export function summarizeFreeRuntime(report) {
  const edge = summarizeCloudSamples(report.samples || [], report.freePlan?.confirmed);
  const samples = report.samples || [];
  if (report.runtime !== 'durable') {
    const modelsVerified = report.runtime === 'stateless' && samples.length > 0
      && samples.every(x => x.tail?.executionModel === 'stateless' && !x.durableTail);
    return { ...edge, modelsVerified, freeCpuBudgetPassed: edge.freeCpuBudgetPassed && modelsVerified };
  }
  const object = summarizeCloudSamples(samples.map(x => ({ ...x, tail: x.durableTail })), report.freePlan?.confirmed, 30000);
  const expectedClass = report.schema === 'epomail.pqc.free-cloud.v1' ? 'FreePqcVerifier'
    : report.schema === 'epomail.free-cloud-mailbox.v1' ? 'FreeMailRuntime' : 'FreePasswordRuntime';
  const modelsVerified = samples.length > 0 && samples.every(x => x.tail?.executionModel === 'stateless'
    && x.durableTail?.executionModel === 'durableObject' && x.durableTail?.entrypoint === expectedClass);
  return { ...edge, durableObject: object, modelsVerified,
    freeCpuBudgetPassed: edge.freeCpuBudgetPassed && object.freeCpuBudgetPassed && modelsVerified };
}

export async function waitForDiagnosticReady(origin, token, tail, attempts = 30) {
  const observations = [];
  let consecutive = 0;
  for (let i = 0; i < attempts; i++) {
    try {
      const response = await fetch(origin + '/ready', { headers: { 'x-probe-token': token }, signal: AbortSignal.timeout(15000) });
      observations.push({ status: response.status, ray: response.headers.get('cf-ray') });
      const body = await response.text();
      if (response.status === 200 && JSON.parse(body).ready === true) {
        consecutive++;
        const event = await tail.waitFor('/ready', 15000);
        if (!event) throw Error('Readiness execution log missing');
        if (consecutive >= 5) return { ready: true, observations };
      } else consecutive = 0;
    } catch (e) { consecutive = 0; observations.push({ error: e.name }); }
    await delay(2000);
  }
  return { ready: false, observations };
}

export async function deleteDiagnosticWorker(api, name) {
  if (!/^epomail-(?:free-probe|pqc-probe)-[a-f0-9-]+$/.test(name)) throw Error('Expected this run\'s disposable worker name');
  await api(`/workers/scripts/${name}`, { method: 'DELETE', allow404: true });
  // The settings endpoint can briefly return a tombstoned configuration after
  // DELETE. Read the actual script inventory, retrying control-plane latency.
  for (let i = 0; i < 6; i++) {
    if (!(await api('/workers/scripts')).some(x => x.id === name)) return true;
    await delay(1000);
  }
  return false;
}

export async function tailWorker(api, name) {
  if (!/^epomail-(?:free-probe|pqc-probe)-[a-f0-9-]+$/.test(name)) throw Error('Only disposable diagnostic workers may be tailed here');
  const session = await api(`/workers/scripts/${name}/tails`, { method: 'POST', body: {} });
  let socket;
  let ping;
  const events = [];
  const stats = { messages: 0, unparsable: 0, unprojected: 0, redactedPaths: 0, closed: false };
  try {
    // Match Wrangler's trace transport, including its unmasked control frame.
    const workerRequire = createRequire(new URL('../../mail-worker/package.json', import.meta.url));
    const WebSocket = createRequire(workerRequire.resolve('wrangler'))('ws');
    socket = new WebSocket(session.url, 'trace-v1', { headers: { 'Sec-WebSocket-Protocol': 'trace-v1' } });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Diagnostic log connection timed out')), 20000);
      socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      socket.addEventListener('error', () => { clearTimeout(timer); reject(Error('Diagnostic log connection failed')); }, { once: true });
    });
    socket.on('message', data => {
      stats.messages++;
      try {
        const raw = JSON.parse(data.toString());
        if (raw.event?.request?.url?.includes('/REDACTED')) stats.redactedPaths++;
        // Paths contain only run-local sample IDs; exclude headers, bodies,
        // query strings, logs and exception stacks from evidence.
        const event = sanitizeTailEvent(raw);
        if (event) events.push(event);
        else stats.unprojected++;
      } catch { stats.unparsable++; /* Never persist raw control frames. */ }
    });
    socket.send(JSON.stringify({ debug: false }), { binary: false, compress: false, mask: false, fin: true });
    ping = setInterval(() => { if (socket.readyState === WebSocket.OPEN) socket.ping('epomail diagnostic'); }, 10000);
    ping.unref();
    socket.once('close', code => { clearInterval(ping); stats.closed = true; stats.closeCode = code; });
    return { events, stats, async waitFor(pathname, timeout = 8000, executionModel) {
      const end = Date.now() + timeout;
      const match = e => e.path === pathname && (!executionModel || e.executionModel === executionModel);
      while (Date.now() < end && !events.some(match)) await delay(100);
      return events.find(match) || null;
    }, async close() {
      clearInterval(ping);
      socket.close();
      await api(`/workers/scripts/${name}/tails/${session.id}`, { method: 'DELETE', allow404: true });
    } };
  } catch (error) {
    clearInterval(ping);
    socket?.close();
    await api(`/workers/scripts/${name}/tails/${session.id}`, { method: 'DELETE', allow404: true });
    throw error;
  }
}
