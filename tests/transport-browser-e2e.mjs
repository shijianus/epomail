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
		await route.fulfill({ json: { code: 200, data: {
			scope: 'client_edge', state: state === 'classical' ? state : 'hybrid', group, tlsVersion, observedAt: new Date().toISOString()
		} } });
	});
	const hybrid = status.locator('.hybrid');
	await refresh.click();
	await hybrid.waitFor();
	assert.match(await status.innerText(), /TLS 1\.3 · X25519MLKEM768/);
	try {
		scenario = 'pending';
		await Promise.all([page.waitForRequest(base + endpoint), refresh.click()]);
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
	for (scenario of ['inconsistent', 'unavailable']) {
		await refresh.click();
		await status.getByText(unknown, { exact: true }).waitFor();
		assert.equal(await hybrid.count(), 0);
		assert.equal(await status.locator('time').count(), 0);
	}
	scenario = 'hybrid';
	await page.evaluate(() => navigator.connection.dispatchEvent(new Event('change')));
	await hybrid.waitFor();
	await summary.press('Space');
	await hybrid.waitFor({ state: 'detached' });
	assert.equal(await summary.evaluate(el => el === document.activeElement), true);
	console.log('T02: refresh, interrupted check, reconnect, inconsistent group, failure and network change');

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
}

await withLocalStack(run, { enableTransportInfo: true });
console.log('Transport browser regression passed (cleanup complete)');
