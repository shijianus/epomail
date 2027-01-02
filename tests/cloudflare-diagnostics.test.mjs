import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeTailEvent, summarizeCloudSamples, summarizeFreeRuntime, verifyFreePlan } from '../scripts/lib/cloudflare-diagnostics.mjs';

test('cloud evidence excludes credentials, arbitrary queries, console output and exception contents', () => {
  const event = sanitizeTailEvent({ event: { request: { url: 'https://example.com/api/login?probe=sampleab&token=never-record',
    headers: { authorization: 'secret' }, body: 'password' }, response: { status: 503 } },
    outcome: 'exceededCpu', cpuTime: 10, wallTime: 12, scriptVersion: { id: 'version' },
    logs: [{ message: ['private payload'] }], exceptions: [{ name: 'Error', message: 'CPU limit private-payload', stack: 'secret' }] });
  assert.equal(event.sampleId, 'sampleab'); assert.equal(event.outcome, 'exceededCpu');
  assert.equal(event.exceptions[0].resourceSignal, true);
  assert.doesNotMatch(JSON.stringify(event), /secret|password|never-record|private|headers|stack/);
  assert.equal(sanitizeTailEvent({ event: { request: { url: 'https://example.com/private-mail/123' } } }), null);
  assert.equal(sanitizeTailEvent({}), null);
});

test('missing CPU data stays unknown and unknown sample identifiers are excluded', () => {
  const event = sanitizeTailEvent({ event: { request: { url: 'https://example.com/verify/sampleaa?probe=credential' } }, outcome: 'ok' });
  assert.equal(event.cpuTime, null); assert.equal(event.wallTime, null); assert.equal(event.sampleId, undefined);
});

test('a nonsecret sample header correlates Cloudflare-redacted paths without retaining arbitrary headers', () => {
  const event = sanitizeTailEvent({ event: { request: { url: 'https://example.com/derive/REDACTED', headers: {
    'x-epomail-probe-sample': 'sampleab', Authorization: 'private' } } }, executionModel: 'durableObject', entrypoint: 'FreePasswordRuntime' });
  assert.equal(event.path, '/derive/sampleab'); assert.equal(event.sampleId, 'sampleab');
  assert.equal(event.executionModel, 'durableObject'); assert.doesNotMatch(JSON.stringify(event), /Authorization|private/);
});

test('Durable Objects require both measured execution models and the correct class budget', () => {
  const input = { schema: 'epomail.free-cloud-diagnostics.v1', runtime: 'durable', freePlan: { confirmed: true }, samples: [
    { correct: true, httpStatus: 200, tail: { outcome: 'ok', cpuTime: 1, executionModel: 'stateless' },
      durableTail: { outcome: 'ok', cpuTime: 200, executionModel: 'durableObject', entrypoint: 'FreePasswordRuntime' } }
  ] };
  assert.equal(summarizeFreeRuntime(input).freeCpuBudgetPassed, true);
  input.samples[0].durableTail.cpuTime = 30001; assert.equal(summarizeFreeRuntime(input).freeCpuBudgetPassed, false);
  input.samples[0].durableTail.cpuTime = 200;
  input.samples[0].durableTail.executionModel = 'stateless'; assert.equal(summarizeFreeRuntime(input).freeCpuBudgetPassed, false);
});

test('Free CPU budget fails despite all requests returning successful hashes', () => {
  const summary = summarizeCloudSamples([{ correct: true, httpStatus: 200, tail: { outcome: 'ok', cpuTime: 110 } }], true);
  assert.equal(summary.functionalPassed, true); assert.equal(summary.traceComplete, true);
  assert.equal(summary.freeCpuBudgetPassed, false); assert.equal(summary.fullProductAcceptance, false);
});

test('Free acceptance fails closed on unconfirmed plans, missing logs and empty measurements', () => {
  const valid = { correct: true, httpStatus: 200, tail: { outcome: 'ok', cpuTime: 8 } };
  assert.equal(summarizeCloudSamples([valid], false).freeCpuBudgetPassed, false);
  assert.equal(summarizeCloudSamples([{ ...valid, tail: null }], true).freeCpuBudgetPassed, false);
  assert.equal(summarizeCloudSamples([{ ...valid, tail: { outcome: 'ok', cpuTime: null } }], true).freeCpuBudgetPassed, false);
  assert.equal(summarizeCloudSamples([], true).functionalPassed, false);
  assert.equal(summarizeCloudSamples([], true).freeCpuBudgetPassed, false);
  assert.equal(summarizeCloudSamples([valid], true).freeCpuBudgetPassed, true);
});

test('real runtime failure remains a failure when CPU time is within the stated limit', () => {
  const summary = summarizeCloudSamples([{ correct: false, httpStatus: 503, tail: { outcome: 'exceededCpu', cpuTime: 10 } }], true);
  assert.equal(summary.http5xx, 1); assert.equal(summary.functionalPassed, false); assert.equal(summary.freeCpuBudgetPassed, false);
});

test('plan verification recognizes only the exact Cloudflare Free restriction', async () => {
  const api = async () => { throw Object.assign(Error('validation'), { status: 400, codes: [100328] }); };
  assert.equal((await verifyFreePlan(api, 'epomail-free-probe-12345678')).confirmed, true);
  await assert.rejects(verifyFreePlan(async () => ({}), 'epomail-free-probe-12345678'), /not confirmed Free/);
  await assert.rejects(verifyFreePlan(api, 'epomail'), /disposable/);
  await assert.rejects(verifyFreePlan(async () => { throw Object.assign(Error('unauthorized'), { status: 401, codes: [10000] }); }, 'epomail-free-probe-12345678'), /unauthorized/);
});
