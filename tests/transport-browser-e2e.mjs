#!/usr/bin/env node
// T02 / U01: the isolated Worker must report unknown. Only the explicitly
// intercepted cases exercise a simulated edge, never T04 staging evidence.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { launchForLoopbackOrigin } from './helpers/isolated-chromium.mjs';
import { localEnvironment, withLocalStack } from './helpers/local-stack.mjs';

const endpoint = '/api/my/transport-security';
const panel = '.transport-security';

async function run({ base, jwtSecret, addCleanup, tempDir }) {
	const init = await fetch(`${base}/api/init`, { method: 'POST', headers: { 'x-init-secret': jwtSecret } });
	assert.equal(init.status, 200);
	const password = (await init.text()).match(/Initial admin password:\s*(\S+)/)?.[1];
	assert.ok(password, 'missing isolated owner password');
	const home = join(tempDir, 'browser-home');
	await mkdir(home, { mode: 0o700 });
	const browser = await launchForLoopbackOrigin(chromium, base, { env: localEnvironment(home), headless: true });
	addCleanup(() => browser.close());
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	const page = await context.newPage();
	const pageErrors = [];
	page.on('pageerror', error => pageErrors.push(error.message));
	let checks = 0;
	page.on('request', req => { if (req.url() === base + endpoint) checks++; });
	const card = page.locator(panel);
	const summary = card.locator('summary');
	const status = card.getByRole('status');
	const refresh = card.getByRole('button');
	await page.goto(`${base}/login/`, { waitUntil: 'domcontentloaded' });
	await page.fill('input[type="email"]', 'admin@example.com');
	await page.fill('input[type="password"]', password);
	await Promise.all([
		page.waitForResponse(res => res.url().includes('/api/email/list') && res.status() === 200, { timeout: 90000 }),
		page.click('button[type="submit"]')
	]);
	await page.goto(`${base}/mail/u/0/#settings/security`, { waitUntil: 'domcontentloaded' });
	await summary.waitFor();
	assert.equal(checks, 0, 'no check before opening');
	const [res] = await Promise.all([
		page.waitForResponse(r => r.url() === base + endpoint),
		summary.press('Enter')
	]);
	assert.equal(res.status(), 200);
	assert.equal(res.headers()['cache-control'], 'private, no-store');
	const { data } = await res.json();
	assert.deepEqual(data, { scope: 'client_edge', state: 'unknown', group: null, tlsVersion: null,
		observedAt: new Date(data.observedAt).toISOString() });
	await status.locator('time').waitFor();
	const unknown = await status.locator('strong').innerText();
	assert.equal(await status.locator('.hybrid').count(), 0);
	console.log('T02: real sign-in and first check, private local unknown');

	let scenario = 'hybrid';
	let release;
	const pending = new Promise(resolve => { release = resolve; });
	await page.route(`**${endpoint}`, async route => {
		const state = scenario;
		if (state === 'unavailable') return route.fulfill({ status: 503, json: { code: 503 } });
		if (state === 'disabled') return route.fulfill({ status: 404, json: { code: 404, errorCode: 'TRANSPORT_DISABLED' } });
		if (state === 'pending') await pending;
		const group = state === 'classical' ? 'X25519' : 'X25519MLKEM768';
		const tlsVersion = state === 'inconsistent' ? 'TLS 1.2' : 'TLS 1.3';
		const observedAt = state === 'invalidTime' ? '2026-02-30T10:00:00.000Z' : new Date().toISOString();
		await route.fulfill({ json: { code: 200, data: {
			scope: 'client_edge', state: state === 'classical' ? state : 'hybrid', group, tlsVersion, observedAt
		} } });
	});
	const hybrid = status.locator('.hybrid');
	assert.equal(await status.getAttribute('aria-live'), 'polite');
	assert.equal(await status.getAttribute('aria-atomic'), 'true');
	await summary.press('Tab');
	const focused = () => refresh.evaluate(button => button === document.activeElement);
	assert.ok(await focused(), 'refresh is the next tab stop');
	await page.keyboard.press('Enter');
	await hybrid.waitFor();
	assert.ok(await focused(), 'keyboard refresh retains focus');
	assert.match(await status.innerText(), /TLS 1\.3 · X25519MLKEM768/);
	try {
		scenario = 'pending';
		const previous = checks;
		await Promise.all([page.waitForRequest(base + endpoint), page.keyboard.press('Space')]);
		assert.equal(await status.getAttribute('aria-busy'), 'true');
		assert.equal(await refresh.getAttribute('aria-disabled'), 'true');
		assert.ok(await focused(), 'loading does not drop focus');
		await page.keyboard.press('Enter');
		assert.equal(checks, previous + 1, 'ignore repeated activation during a pending check');
		assert.equal(await hybrid.count(), 0, 'refresh clears the old observation before a reply');
		await context.setOffline(true);
		await status.getByText(unknown, { exact: true }).waitFor();
		assert.equal(await status.locator('time').count(), 0);
		scenario = 'classical';
		await context.setOffline(false);
		await status.getByText('TLS 1.3 · X25519', { exact: true }).waitFor();
	} finally {
		release();
	}
	for (scenario of ['inconsistent', 'invalidTime', 'unavailable']) {
		await Promise.all([page.waitForResponse(base + endpoint), refresh.click()]);
		await status.getByText(unknown, { exact: true }).waitFor();
		assert.equal(await hybrid.count(), 0);
		assert.equal(await status.locator('time').count(), 0);
	}
	scenario = 'hybrid';
	await page.evaluate(() => navigator.connection.dispatchEvent(new Event('change')));
	await hybrid.waitFor();
	// Simulate the two lifecycle events; this is not a real device BFCache result.
	const transition = name => page.evaluate(type => window.dispatchEvent(new PageTransitionEvent(type, { persisted: true })), name);
	await transition('pagehide');
	await hybrid.waitFor({ state: 'detached' });
	assert.equal(await status.locator('time').count(), 0);
	const hiddenChecks = checks;
	await page.evaluate(() => navigator.connection.dispatchEvent(new Event('change')));
	assert.equal(await status.getAttribute('aria-busy'), 'false', 'a suspended page ignores network events');
	assert.equal(checks, hiddenChecks);
	scenario = 'classical';
	await transition('pageshow');
	await status.getByText('TLS 1.3 · X25519', { exact: true }).waitFor();
	await summary.press('Space');
	await status.locator('time').waitFor({ state: 'detached' });
	const closedChecks = checks;
	await transition('pageshow');
	assert.equal(checks, closedChecks, 'no refresh after closing');
	assert.equal(await summary.evaluate(el => el === document.activeElement), true);
	console.log('T02: keyboard focus, busy state, reconnect, invalid observations, network and page restore events');
	scenario = 'hybrid';

	// Vary only the language preference; retain the real authenticated response
	// and the server-provided feature flag for each isolated page load.
	let lang;
	await page.route('**/api/my/loginUserInfo', async route => {
		const response = await route.fetch();
		const json = await response.json();
		json.data.lang = lang;
		json.data.themeMode = 'auto';
		await route.fulfill({ response, json });
	});
	for (lang of ['zh', 'zh-Hant', 'en', 'es', 'fr', 'nl']) {
		const { default: messages } = await import(`../mail-vue/src/i18n/${lang}.js`);
		await page.reload({ waitUntil: 'domcontentloaded' });
		await card.getByText(messages.transportTitle, { exact: true }).waitFor();
		await summary.press('Enter');
		await status.getByText(messages.transportHybrid, { exact: true }).waitFor();
		assert.equal(await refresh.innerText(), messages.refresh);
		for (const colorScheme of ['light', 'dark']) {
			await page.emulateMedia({ colorScheme });
			await page.waitForFunction(dark => document.documentElement.classList.contains('dark') === dark, colorScheme === 'dark');
			for (const width of [320, 390, 1440]) {
				await page.setViewportSize({ width, height: 844 });
				await summary.scrollIntoViewIfNeeded();
				assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1),
					`${lang} ${colorScheme} ${width}: connection card overflows`);
			}
		}
		console.log(`U01: ${lang} × light/dark × 320/390/1440`);
	}
	scenario = 'disabled';
	await refresh.click();
	await card.waitFor({ state: 'detached' });
	await page.goto(`${base}/mail/u/0/#manage/admin/analysis`, { waitUntil: 'domcontentloaded' });
	const samples = page.locator('.transport-checks');
	await samples.waitFor();
	const { default: nl } = await import('../mail-vue/src/i18n/nl.js');
	assert.equal(await samples.getByText(nl.transportNoSamples, { exact: false }).count(), 2);
	console.log('T03: local observations are not counted, both empty denominators are labelled');

	let analysisLoads = 0;
	await page.route('**/api/analysis/echarts?*', async route => {
		const response = await route.fetch();
		const json = await response.json();
		json.data.transportChecks = { day: '2026-12-31', H: 3, C: 1, U: 1, coverage: 0.75, unknownRate: 0.2 };
		analysisLoads++;
		await route.fulfill({ response, json });
	});
	await page.goto(`${base}/mail/u/0/#settings/security`);
	await summary.waitFor();
	await page.goto(`${base}/mail/u/0/#manage/admin/analysis`);
	await samples.getByText(/75/).waitFor();
	assert.match(await samples.innerText(), /20/);
	assert.equal(analysisLoads, 1, 'returning to the cached analysis page reloads samples once');
	for (const colorScheme of ['light', 'dark']) {
		await page.emulateMedia({ colorScheme });
		await page.waitForFunction(dark => document.documentElement.classList.contains('dark') === dark, colorScheme === 'dark');
	}
	assert.deepEqual(pageErrors, [], 'theme changes and cached-page return have no runtime errors');
	await page.setViewportSize({ width: 390, height: 844 });
	await page.waitForFunction(() => {
		const chart = document.querySelector('.increase-line');
		const canvas = chart?.querySelector('canvas');
		return canvas && Math.abs(canvas.getBoundingClientRect().width - chart.clientWidth) <= 1;
	});
	assert.deepEqual(pageErrors, [], 'analysis charts resize without runtime errors');
	console.log('T03: nonzero samples, cached-page refresh, theme changes and responsive charts (controlled counts)');
}

await withLocalStack(run, { enableTransportInfo: true });
console.log('Transport browser regression passed (cleanup complete)');
