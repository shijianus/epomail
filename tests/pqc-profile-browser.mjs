// E0 only: real Chromium + dedicated Web Worker, loopback network, disposable keys.
// Reports contain outcomes and timings; no keys, passphrases, plaintext or ciphertext.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import * as pgp from 'openpgp';
import { createPqcProfile, PQC_PROFILE } from '../scripts/lib/pqc-profile.mjs';
import { launchForLoopbackOrigin } from './helpers/isolated-chromium.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const pgpRoot = path.resolve(path.dirname(require.resolve('openpgp')), '../..');
const workerSource = `
import * as pgp from '/openpgp.mjs';
import {createPqcProfile} from '/profile.mjs';
let profile, handle, identity;
function assert(value) { if(!value) throw Error('E0_BROWSER_ASSERTION'); }
onmessage=async ({data})=>{
  try {
    let result;
    const started=performance.now();
    if(data.operation==='initialize') {
      profile=createPqcProfile(pgp);
      const passphrase=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
      identity=await profile.generate(passphrase);
      // Restoration in a fresh adapter is mandatory before any private use.
      profile=createPqcProfile(pgp);
      handle=await profile.restore(identity.backup,passphrase,identity.fingerprint);
      result={...identity,passphrase};
    } else if(data.operation==='roundtrip') {
      const clear=await profile.decrypt(data.ciphertext,handle,data.certificate,data.fingerprint);
      assert(clear.bytes.length===data.expected.length&&clear.bytes.every((v,i)=>v===data.expected[i]));
      const ciphertext=await profile.encrypt(data.expected,handle,data.certificate,data.fingerprint);
      const signature=await profile.sign(data.challenge,handle);
      result={ciphertext,signature,verified:true};
    } else if(data.operation==='budget') {
      const samples=[];
      const bytes=new Uint8Array(data.size);
      for(let offset=0;offset<bytes.length;offset+=65536)crypto.getRandomValues(bytes.subarray(offset,offset+65536));
      let maxCiphertextBytes=0;
      try {
        for(let i=0;i<data.samples;i++){
          const t=performance.now();
          const ciphertext=await profile.encrypt(bytes,handle,data.certificate,data.fingerprint);
          const encrypted=performance.now();
          const clear=await profile.decrypt(ciphertext,handle,identity.publicCertificate,identity.fingerprint);
          const decrypted=performance.now();
          assert(clear.bytes.length===bytes.length&&clear.bytes.every((v,j)=>v===bytes[j]));
          samples.push({encryptMs:encrypted-t,decryptVerifyMs:decrypted-encrypted});
          maxCiphertextBytes=Math.max(maxCiphertextBytes,ciphertext.length);
          ciphertext.fill(0);clear.bytes.fill(0);
        }
      } finally {bytes.fill(0);}
      const stats=key=>{const v=samples.map(s=>s[key]).sort((a,b)=>a-b);return {p50Ms:v[Math.ceil(v.length*.5)-1],p95Ms:v[Math.ceil(v.length*.95)-1],maxMs:v[v.length-1]};};
      result={samples:samples.length,payloadBytes:data.size,maxCiphertextBytes,encrypt:stats('encryptMs'),decryptVerify:stats('decryptVerifyMs'),workerHeapMeasurement:'UNAVAILABLE'};
    } else if(data.operation==='lock') {
      assert(profile.lock(handle));
      try {await profile.sign(new Uint8Array([1]),handle);throw Error('LOCK_NOT_ENFORCED');}
      catch(error) {assert(error.code==='KEY_LOCKED');}
      identity.backup.fill(0);identity=null;handle=null;
      result={locked:true};
    } else throw Error('UNKNOWN_TEST_OPERATION');
    postMessage({id:data.id,ok:true,result,elapsedMs:performance.now()-started});
  } catch {postMessage({id:data.id,ok:false,error:'E0_BROWSER_FAILED'});}
};`;
const routes = new Map([
  ['/', { type: 'text/html', bytes: Buffer.from('<!doctype html><meta charset="utf-8"><title>E0 isolated verification</title>') }],
  ['/worker.mjs', { type: 'text/javascript', bytes: Buffer.from(workerSource) }],
  ['/profile.mjs', { type: 'text/javascript', bytes: readFileSync(path.join(root, 'scripts/lib/pqc-profile.mjs')) }],
  ['/openpgp.mjs', { type: 'text/javascript', bytes: readFileSync(path.join(pgpRoot, 'dist/openpgp.min.mjs')) }]
]);
const server = createServer((request, response) => {
  const item = request.method === 'GET' && routes.get(request.url);
  if (!item) { response.writeHead(404).end(); return; }
  response.writeHead(200, { 'content-type': item.type, 'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'" });
  response.end(item.bytes);
});
const report = { schema: 'epomail.pqc.e0-browser.v1', profile: PQC_PROFILE, implementation: 'openpgp@6.4.0',
  observedAt: new Date().toISOString(), scope: 'same-library-node-browser-web-worker', checks: [], cleanup: {} };
let browser, context, handle, bobHandle, client, recovered, alice, bob;
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await launchForLoopbackOrigin(chromium, origin, { headless: true });
  report.browser = browser.version();
  context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const slowdown = Number(process.env.EPOMAIL_PQC_CPU_SLOWDOWN || 1);
  assert.ok([1, 4].includes(slowdown), 'CPU slowdown must be 1 or 4');
  if (slowdown !== 1) {
    const session = await context.newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
  }
  report.device = { kind: 'desktop-browser', cpuSlowdown: slowdown, physicalMobileDevice: false };
  await page.goto(origin, { waitUntil: 'load' });
  await page.evaluate(() => {
    globalThis.e0Worker = new Worker('/worker.mjs', { type: 'module' });
    globalThis.e0Requests = new Map();
    e0Worker.onmessage = ({ data }) => e0Requests.get(data.id)?.(data);
  });
  const call = async payload => {
    const response = await page.evaluate(async payload => {
      const id = crypto.randomUUID();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { e0Requests.delete(id); reject(Error('E0_WORKER_TIMEOUT')); }, payload.operation === 'budget' ? 300000 : 60000);
        e0Requests.set(id, value => { clearTimeout(timer); e0Requests.delete(id); resolve(value); });
        const parsed = { ...payload, id };
        for (const key of ['ciphertext', 'certificate', 'expected', 'challenge']) if (parsed[key]) parsed[key] = Uint8Array.from(parsed[key]);
        e0Worker.postMessage(parsed);
      });
    }, payload);
    assert.equal(response.ok, true, response.error);
    return response;
  };
  const initialized = await call({ operation: 'initialize' });
  bob = initialized.result;
  // Playwright serializes typed arrays from evaluate as objects with numeric
  // keys. Convert locally; never write these disposable backup bytes to disk.
  const asBytes = value => Uint8Array.from(Object.values(value));
  bob.publicCertificate = asBytes(bob.publicCertificate); bob.backup = asBytes(bob.backup);
  report.checks.push({ id: 'BROWSER-WORKER-GENERATE-AND-RESTORE', status: 'PASS', elapsedMs: initialized.elapsedMs,
    certificateBytes: bob.publicCertificate.length, protectedBackupBytes: bob.backup.length });
  client = createPqcProfile(pgp);
  const password = randomBytes(32).toString('base64url');
  alice = await client.generate(password);
  handle = await client.restore(alice.backup, password, alice.fingerprint);
  recovered = createPqcProfile(pgp);
  bobHandle = await recovered.restore(bob.backup, bob.passphrase, bob.fingerprint);
  report.checks.push({ id: 'BROWSER-BACKUP-RESTORED-IN-NODE', status: 'PASS' });
  const challenge = randomBytes(32);
  for (const size of [4096, 128 * 1024]) {
    const input = randomBytes(size);
    const ciphertext = await client.encrypt(input, handle, bob.publicCertificate, bob.fingerprint);
    const reply = await call({ operation: 'roundtrip', ciphertext: [...ciphertext], certificate: [...alice.publicCertificate],
      fingerprint: alice.fingerprint, expected: [...input], challenge: [...challenge] });
    const clear = await client.decrypt(asBytes(reply.result.ciphertext), handle, bob.publicCertificate, bob.fingerprint);
    assert.deepEqual(clear.bytes, new Uint8Array(input));
    assert.equal(await client.verify(challenge, asBytes(reply.result.signature), bob.publicCertificate, bob.fingerprint), true);
    assert.deepEqual((await recovered.decrypt(ciphertext, bobHandle, alice.publicCertificate, alice.fingerprint)).bytes, new Uint8Array(input));
    report.checks.push({ id: `NODE-BROWSER-BIDIRECTIONAL-${size}`, status: 'PASS', elapsedMs: reply.elapsedMs,
      scope: 'same-implementation-cross-runtime', payloadBytes: size, ciphertextBytes: ciphertext.length });
    input.fill(0); ciphertext.fill(0); clear.bytes.fill(0);
  }
  if (process.env.EPOMAIL_PQC_BUDGET === 'true') {
    report.performance = [];
    for (const size of [320 * 1024, 8 * 1024 * 1024 - 65536]) {
      const measured = await call({ operation: 'budget', size, samples: 30,
        certificate: [...alice.publicCertificate], fingerprint: alice.fingerprint });
      const result = measured.result;
      assert.equal(result.samples, 30); assert.ok(result.maxCiphertextBytes <= 8 * 1024 * 1024);
      report.performance.push({ ...result, scope: 'synthetic-binary-payload; no mail-product-integration',
        withinDesktopTypicalBudget: size === 320 * 1024
          ? result.encrypt.p95Ms <= 1500 && result.decryptVerify.p95Ms <= 1500 : null });
    }
  }
  assert.equal((await call({ operation: 'lock' })).result.locked, true);
  report.checks.push({ id: 'WORKER-LOCK-REJECTS-PRIVATE-USE', status: 'PASS' });
  await page.evaluate(() => e0Worker.terminate());
  report.cleanup.webWorkerTerminated = true;
  report.passed = true;
} catch (error) {
  report.passed = false; report.error = error.name === 'AssertionError' ? 'E0_ASSERTION_FAILED' : 'E0_BROWSER_FAILED';
  console.error('E0 browser verification failed:', error.message.slice(0, 250));
  process.exitCode = 1;
} finally {
  client?.lock(handle); recovered?.lock(bobHandle);
  alice?.backup.fill(0); bob?.backup.fill(0);
  await context?.close(); await browser?.close();
  await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  report.cleanup.browserClosed = true; report.cleanup.loopbackServerClosed = true;
  report.independentInterop = 'NOT_RUN'; report.mobileDeviceBudget = 'NOT_RUN'; report.productionEnabled = false;
  if (process.env.EPOMAIL_PQC_BROWSER_REPORT) writeFileSync(process.env.EPOMAIL_PQC_BROWSER_REPORT, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
