import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { summarizeFreeRuntime } from './lib/cloudflare-diagnostics.mjs';

// Recompute from raw samples; never trust a handwritten passed:true, averages,
// HTTP success alone, paid-plan grace, or isolated E0 as product acceptance.
export function evaluateFreePlanEvidence(reports) {
  const blocking = [];
  const summaries = {};
  const require = (ok, id, reason) => { if (!ok) blocking.push({ id, reason }); };
  for (const [id, schema, minimum, cleanup] of [
    ['password', 'epomail.free-cloud-diagnostics.v1', 30, ['workerDeleted', 'tailClosed']],
    ['pqc', 'epomail.pqc.free-cloud.v1', 30, ['workerDeleted', 'tailClosed', 'privateHandleLocked', 'backupBufferCleared']],
    ['mailbox', 'epomail.free-cloud-mailbox.v1', 30, ['workerDeleted', 'tailClosed', 'databaseDeleted', 'kvDeleted']]
  ]) {
    const report = reports?.[id];
    if (!report || report.schema !== schema) { require(false, id, 'Missing applicable cloud report'); continue; }
    const date = Date.parse(report.observedAt);
    require(Number.isFinite(date) && date <= Date.now() && Date.now() - date <= 7 * 86400000, id, 'Evidence must be observed within the last seven days');
    require(report.freePlan?.confirmed === true && report.freePlan?.code === 100328 && report.freePlan?.subscriptionChanged === false,
      id, 'Cloudflare must confirm the Free account restriction');
    require(['stateless', 'durable'].includes(report.runtime), id, 'Explicitly identify the measured execution runtime');
    const samples = Array.isArray(report.samples) ? report.samples : [];
    const summary = summaries[id] = summarizeFreeRuntime({ ...report, samples });
    require(samples.length >= minimum, id, `At least ${minimum} actual cloud samples are required`);
    require(summary.functionalPassed && summary.traceComplete, id, 'Every sample must be correct and have an ok execution log');
    require(summary.freeCpuBudgetPassed, id, 'Every measured invocation must fit its verified Free execution budget (edge 10 ms; SQLite object 30000 ms)');
    require(cleanup.every(key => report.cleanup?.[key] === true), id, 'Temporary resources and key handles must be cleaned up');
    if (report.runtime === 'durable') require(report.cleanup?.durableClassDeleted === true, id, 'Temporary SQLite object class must be removed');
    if (id === 'password') require(report.iterations === 210000, id, 'Keep the 210000 password contract');
    if (id === 'pqc') for (const variant of ['valid', 'altered-challenge', 'wrong-fingerprint']) {
      require(samples.filter(x => x.variant === variant).length >= 10, id, 'Require valid composite verification and both negative cases');
    }
    if (id === 'mailbox') for (const check of ['CLOUD-COLD-INIT', 'CLOUD-IDEMPOTENT-INIT', 'SIX-ROLES-ONE-OWNER-210000-CONTRACT',
      'TEN-REAL-PASSWORD-LOGINS-AND-MAILBOX-READS', 'INTERNAL-DELIVERY-REPLAY-NO-DUPLICATE']) {
      require(report.checks?.some(x => x.id === check && x.status === 'PASS'), id, `Missing full API check: ${check}`);
    }
  }
  return { decision: blocking.length ? 'BLOCK' : 'PASS_FREE_RESOURCE_CHECKS',
    fullProductAcceptance: false, blocking, summaries };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const { values } = parseArgs({ options: { password: { type: 'string' }, pqc: { type: 'string' }, mailbox: { type: 'string' } } });
    const reports = Object.fromEntries(['password', 'pqc', 'mailbox'].map(id => [id, values[id] ? JSON.parse(readFileSync(values[id], 'utf8')) : null]));
    const result = evaluateFreePlanEvidence(reports);
    console.log(JSON.stringify(result, null, 2));
    if (result.decision === 'BLOCK') process.exitCode = 1;
  } catch { console.error('Invalid Free plan evidence input'); process.exitCode = 2; }
}
