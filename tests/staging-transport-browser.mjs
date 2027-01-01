import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
const directory = process.env.EPOMAIL_STAGING_CREDENTIAL_DIR;
const reportPath = process.env.EPOMAIL_STAGING_BROWSER_REPORT;
if (!directory || !path.isAbsolute(directory) || !reportPath) throw Error('Explicit Staging credential directory and report path are required');
const access = JSON.parse(readFileSync(path.join(directory, 'staging-access.json'), 'utf8'));
const account = JSON.parse(readFileSync(path.join(directory, 'staging-account.json'), 'utf8'));
const origin = 'https://epomail-staging.epocanvas.workers.dev';
assert.equal(access.origin, origin); assert.equal(account.origin, origin);
const [sourceSha, versionId] = process.argv.slice(2);
assert.match(sourceSha ?? '', /^[0-9a-f]{40}$/);
assert.match(versionId ?? '', /^[0-9a-f-]{36}$/);
const report = { schema: 'epomail.pqc.live-browser.v1', observedAt: new Date().toISOString(), origin,
  sourceSha, versionId, checks: [], cleanup: {} };
const browser = await chromium.launch({ headless: true,
  ...(process.env.EPOMAIL_CHROMIUM_PATH ? { executablePath: process.env.EPOMAIL_CHROMIUM_PATH } : {}) });
let page;
let loginToken;
try {
  const identity = await fetch(origin + '/api/version', { redirect: 'manual', signal: AbortSignal.timeout(30000),
    headers: { 'CF-Access-Client-Id': access.clientId, 'CF-Access-Client-Secret': access.clientSecret } });
  assert.equal(identity.status, 200);
  assert.deepEqual(await identity.json(), { sha: sourceSha, versionId });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block',
    extraHTTPHeaders: { 'CF-Access-Client-Id': access.clientId, 'CF-Access-Client-Secret': access.clientSecret } });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  page = await context.newPage();
  page.on('response', response => {
    if (new URL(response.url()).pathname === '/api/login' && response.request().method() === 'POST' && response.status() === 200) {
      loginToken = response.json().then(body => body.data?.token).catch(() => null);
    }
  });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/login/', { waitUntil: 'domcontentloaded' });
  await page.locator('input[type="email"]').fill(account.email);
  await page.locator('input[type="password"]').fill(account.password);
  await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/api/email/list' && r.status() === 200, { timeout: 90000 }),
    page.locator('button[type="submit"]').click()
  ]);
  report.checks.push({ id: 'REAL-BROWSER-LOGIN', status: 'PASS' });
  assert.ok(await loginToken, 'Real login must create a session');
  await page.goto(origin + '/mail/u/0/#settings/security', { waitUntil: 'domcontentloaded' });
  const card = page.locator('.transport-security');
  await card.locator('summary').waitFor();
  const sentAt = new Date().toISOString();
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/api/my/transport-security'),
    card.locator('summary').press('Enter')
  ]);
  assert.equal(response.status(), 200);
  const data = await response.json();
  assert.equal(data.code, 200); assert.equal(data.data.scope, 'client_edge');
  await card.getByRole('status').locator('time').waitFor();
  const domTime = await card.locator('time').getAttribute('datetime');
  assert.equal(new Date(domTime).getTime(), new Date(data.data.observedAt).getTime());
  report.checks.push({ id: 'T04-REAL-SAME-REQUEST-UI', status: 'PASS', requestStartedAt: sentAt,
    receivedAt: new Date().toISOString(), observation: data.data, renderedTime: domTime,
    cfRay: response.headers()['cf-ray'], cacheControl: response.headers()['cache-control'] });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await card.scrollIntoViewIfNeeded();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    assert.equal(overflow, false);
    const name = reportPath.replace(/\.json$/, '') + `-${width}.png`;
    await page.screenshot({ path: name });
    report.checks.push({ id: `REAL-LAYOUT-${width}`, status: 'PASS', screenshot: name });
  }
  assert.deepEqual(errors, []);
  report.checks.push({ id: 'NO-UNCAUGHT-BROWSER-ERRORS', status: 'PASS' });
} catch (error) {
  report.failure = { name: error.name, code: 'STAGING_BROWSER_ACCEPTANCE_FAILED' };
  process.exitCode = 1;
} finally {
  try {
    const token = await loginToken;
    if (token) {
      const headers = { 'CF-Access-Client-Id': access.clientId, 'CF-Access-Client-Secret': access.clientSecret, token };
      const logout = await fetch(origin + '/api/logout', { method: 'DELETE', headers, redirect: 'manual', signal: AbortSignal.timeout(30000) });
      assert.equal(logout.status, 200);
      const denied = await fetch(origin + '/api/email/list?size=1&type=0', { headers, redirect: 'manual', signal: AbortSignal.timeout(30000) });
      assert.equal(denied.status, 401); report.cleanup.sessionRevoked = true;
    }
  } catch { report.cleanup.error = 'SESSION_REVOCATION_FAILED'; process.exitCode = 1; }
  await browser.close(); report.cleanup.browserClosed = true;
  report.passed = !report.failure && !report.cleanup.error;
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, cleanup: report.cleanup, failure: report.failure }));
}
