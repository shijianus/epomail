import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFreePlanEvidence } from '../scripts/free-plan-gate.mjs';

function reports() {
  const variants = ['valid', 'altered-challenge', 'wrong-fingerprint'];
  const base = { runtime: 'stateless', observedAt: new Date().toISOString(), freePlan: { confirmed: true, code: 100328, subscriptionChanged: false },
    cleanup: { workerDeleted: true, tailClosed: true, databaseDeleted: true, kvDeleted: true, privateHandleLocked: true, backupBufferCleared: true },
    samples: Array.from({ length: 30 }, (_, i) => ({ correct: true, httpStatus: 200, variant: variants[i % 3], tail: { outcome: 'ok', cpuTime: 2, executionModel: 'stateless' } })) };
  return {
    password: structuredClone({ ...base, schema: 'epomail.free-cloud-diagnostics.v1', iterations: 210000 }),
    pqc: structuredClone({ ...base, schema: 'epomail.pqc.free-cloud.v1' }),
    mailbox: structuredClone({ ...base, schema: 'epomail.free-cloud-mailbox.v1', checks: [
      'CLOUD-COLD-INIT', 'CLOUD-IDEMPOTENT-INIT', 'SIX-ROLES-ONE-OWNER-210000-CONTRACT',
      'TEN-REAL-PASSWORD-LOGINS-AND-MAILBOX-READS', 'INTERNAL-DELIVERY-REPLAY-NO-DUPLICATE'].map(id => ({ id, status: 'PASS' })) })
  };
}
test('resource evidence can only pass the resource gate, never full product acceptance', () => {
  const result = evaluateFreePlanEvidence(reports());
  assert.equal(result.decision, 'PASS_FREE_RESOURCE_CHECKS'); assert.equal(result.fullProductAcceptance, false);
});
test('resource gate recomputes samples and rejects a manually asserted pass', () => {
  const input = reports(); input.password.passed = true; input.password.samples[29].tail.cpuTime = 11;
  assert.equal(evaluateFreePlanEvidence(input).decision, 'BLOCK');
});
test('isolated PQC, missing traces, weak password parameters, paid accounts and cleanup failures cannot pass', () => {
  for (const mutate of [
    r => { delete r.mailbox; }, r => { r.password.iterations = 100000; },
    r => { r.password.samples[0].tail = null; }, r => { r.pqc.freePlan.confirmed = false; },
    r => { r.mailbox.cleanup.kvDeleted = false; }, r => { r.pqc.samples[0].correct = false; },
    r => { r.mailbox.checks = []; }, r => { r.pqc.samples = r.pqc.samples.filter(x => x.variant !== 'altered-challenge'); },
    r => { r.password.observedAt = '2020-01-01'; }
  ]) { const input = reports(); mutate(input); assert.equal(evaluateFreePlanEvidence(input).decision, 'BLOCK'); }
});

test('SQLite resource approval requires the real object class and its completed deletion migration', () => {
  const input = reports();
  for (const [id, name] of [['password', 'FreePasswordRuntime'], ['pqc', 'FreePqcVerifier'], ['mailbox', 'FreeMailRuntime']]) {
    const report = input[id]; report.runtime = 'durable'; report.cleanup.durableClassDeleted = true;
    for (const sample of report.samples) {
      sample.tail.executionModel = 'stateless';
      sample.durableTail = { outcome: 'ok', cpuTime: 200, executionModel: 'durableObject', entrypoint: name };
    }
  }
  assert.equal(evaluateFreePlanEvidence(input).decision, 'PASS_FREE_RESOURCE_CHECKS');
  input.password.cleanup.durableClassDeleted = false;
  assert.equal(evaluateFreePlanEvidence(input).decision, 'BLOCK');
});

test('deleting or disguising the runtime cannot erase the object CPU acceptance boundary', () => {
  for (const runtime of [undefined, null, '', 'unknown', 'stateless']) {
    const input = reports();
    input.password.runtime = runtime;
    input.password.samples[0].durableTail = { outcome: 'ok', cpuTime: 30001, executionModel: 'durableObject' };
    assert.equal(evaluateFreePlanEvidence(input).decision, 'BLOCK');
  }
  const input = reports();
  delete input.password.runtime;
  assert.equal(evaluateFreePlanEvidence(input).decision, 'BLOCK');
  input.password.runtime = 'stateless';
  input.password.samples[0].tail.executionModel = 'durableObject';
  assert.equal(evaluateFreePlanEvidence(input).decision, 'BLOCK');
  input.password.samples[0].tail.executionModel = 'stateless';
  input.password.samples[0].tail.cpuTime = -1;
  assert.equal(evaluateFreePlanEvidence(input).decision, 'BLOCK');
});
