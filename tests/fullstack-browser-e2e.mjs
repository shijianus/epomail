/**
 * Browser end-to-end test against a real local stack.
 *
 * Uses a throwaway local Worker / D1 / KV and the built login and mail apps.
 * The OAuth completion callback alone is intercepted. Mailbox actions, search,
 * session setup and independent reads go through the actual loopback APIs.
 * The browser, its profile and the entire test stack are destroyed on exit.
 *
 * What it proves:
 *   - the login app posts to the real /api/login and stores a real session;
 *   - the post-login URL (/mail/u/N/#inbox) is understood by the mail app's
 *     custom account history and lands on the inbox, not on the profile/404
 *     fallback;
 *   - the mailbox APIs answer with 200 during that first render;
 *   - the security settings page renders its linked-identity section from the
 *     real /api/my/oauthIdentities response;
 *   - removing the stored token sends the user back to /login/.
 *
 * Usage: node tests/fullstack-browser-e2e.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { localEnvironment, withLocalStack } from './helpers/local-stack.mjs';
import { launchForLoopbackOrigin } from './helpers/isolated-chromium.mjs';

const results = [];
const failures = [];
function check(name, fn) {
	try {
		fn();
		results.push(`PASS ${name}`);
	} catch (err) {
		failures.push(`${name}: ${err.message}`);
		results.push(`FAIL ${name}: ${err.message}`);
		throw err;
	}
}

// An older stored official message used white text over an inline gradient
// and fixed-width content. Sending those bytes through the API also exercises
// the reader for existing HTML after an upgrade.
const legacyBrandSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="76" height="76">
	<defs><linearGradient id="epomailLogoGrad"><stop offset="0%" stop-color="#00F5D4"/></linearGradient>
	<mask id="epomailCutout"><rect width="100%" height="100%" fill="white"/></mask></defs>
	<path d="M10 10h100v100z" fill="url(#epomailLogoGrad)" mask="url(#epomailCutout)"/>
</svg>`;
const legacyNotice = {
	subject: 'Stored official mail layout',
	content: `<div style="width:100%;max-width:100%">
		<div style="background:linear-gradient(135deg,#0078D4,#4338ca);padding:40px 42px">
			<h1 style="font-size:26px;color:#fff">Stored welcome heading</h1>
			<p style="font-size:14.5px;color:rgba(255,255,255,0.95)">Stored welcome paragraph</p>
			<div style="width:92px;height:92px;border-radius:22px;background:rgba(255,255,255,0.18);border:1px solid #aaa">
				${legacyBrandSvg}
			</div>
		</div>
		<div style="display:flex;flex-wrap:wrap">
			<div style="min-width:300px">Service information</div>
			<div style="width:300px">Mailbox information</div>
		</div>
	</div>`
};

const ordinaryMail = {
	subject: 'Ordinary mail privacy fixture',
	content: `<h2>Meeting update</h2><p>Friday at nine</p>
    <table width="2600"><tr><td>Wide report</td><td>Last column</td></tr></table>
    <table width="700"><tr><td>Meeting agenda</td></tr></table>
    <p>End of report</p>${legacyBrandSvg}<img src="https://tracker.invalid/epomail-reader-check.png" alt="">`
};

async function sendReaderFixtures(page) {
	await page.evaluate(async ({ notice, ordinary }) => {
		const session = JSON.parse(sessionStorage.getItem('epomail_tab_identity'));
		async function request(route, body) {
			const response = await fetch('/api/' + route, {
				method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', token: session.token },
				body: body ? JSON.stringify(body) : undefined
			});
			const result = await response.json();
			if (response.status !== 200 || result.code !== 200) throw new Error('Fixture failed at ' + route);
			return result.data;
		}
		await request('setting/sendGlobalEmail', { ...notice, targetType: 'all' });
		const accounts = await request('account/list');
		await request('email/send', {
			...ordinary, accountId: (accounts.list ?? accounts)[0].accountId, receiveEmail: ['admin@example.com'],
			text: 'Friday at nine', sendType: 0, attachments: [], idempotencyKey: 'reader-e2e-ordinary'
		});
	}, { notice: legacyNotice, ordinary: ordinaryMail });
}

async function measureMailText(locator) {
	await locator.scrollIntoViewIfNeeded();
	return locator.evaluate(element => {
		const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
		ctx.canvas.width = ctx.canvas.height = 1;
		function rgba(color) {
			ctx.clearRect(0, 0, 1, 1);
			ctx.fillStyle = color;
			ctx.fillRect(0, 0, 1, 1);
			return ctx.getImageData(0, 0, 1, 1).data;
		}
		function over(color, background) {
			const [r, g, b, alpha] = rgba(color);
			return [r, g, b].map((channel, i) => (channel * alpha + background[i] * (255 - alpha)) / 255);
		}
		function luminance(channels) {
			const [r, g, b] = channels.map(value => {
				const s = value / 255;
				return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
			});
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		}
		const colors = [];
		for (let node = element; node; node = node.parentElement ?? node.getRootNode().host) {
			colors.push(getComputedStyle(node).backgroundColor);
		}
		const backdrop = colors.reverse().reduce((bg, color) => over(color, bg), [255, 255, 255]);
		const style = getComputedStyle(element);
		const values = [luminance(backdrop), luminance(over(style.color, backdrop))].sort((a, b) => b - a);
		const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
		let text;
		do { text = texts.nextNode(); } while (text && !text.textContent.trim());
		if (!text) throw new Error('Empty mail text');
		const range = document.createRange();
		const first = text.textContent.search(/\S/);
		range.setStart(text, first);
		range.setEnd(text, first + 1);
		const rect = range.getBoundingClientRect();
		return {
			font: parseFloat(style.fontSize) * element.currentCSSZoom,
			glyphHeight: rect.height,
			visible: rect.left >= -1 && rect.right <= innerWidth + 1 && rect.bottom > 0 && rect.top < innerHeight,
			contrast: (values[0] + 0.05) / (values[1] + 0.05)
		};
	});
}

async function checkWelcomeEmblem(page, label) {
	await page.setViewportSize({ width: 320, height: 740 });
	const reader = page.locator('.shadow-content').first();
	// Previously shipped mail reserved a 92px square for its inline brand SVG.
	// A retained panel must contain visible ink after sanitization. No visible
	// panel is also valid when a decorative image has been omitted.
	const panels = reader.locator('div[style*="width: 92px"][style*="height: 92px"]');
	const coverage = [];
	for (const panel of await panels.all()) {
		if (!await panel.isVisible()) continue;
		const hasMark = await panel.evaluate(element => {
			element.scrollIntoView({ block: 'center', behavior: 'instant' });
			const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
			let item;
			while ((item = text.nextNode())) {
				if (item.textContent.trim() && item.parentElement.checkVisibility()) return true;
			}
			if ([...element.querySelectorAll('img')].some(image => image.complete && image.naturalWidth && image.checkVisibility())) return true;
			return [null, '::before', '::after'].some(pseudo => {
				const style = getComputedStyle(element, pseudo);
				return style.backgroundImage !== 'none' || (pseudo && !['none', 'normal', '""'].includes(style.content));
			});
		});
		if (!hasMark) { coverage.push(0); continue; }
		const png = await panel.screenshot();
		coverage.push(await page.evaluate(async encoded => {
			const file = Uint8Array.from(atob(encoded), letter => letter.charCodeAt(0));
			const bitmap = await createImageBitmap(new Blob([file], { type: 'image/png' }));
			const canvas = document.createElement('canvas');
			canvas.width = bitmap.width;
			canvas.height = bitmap.height;
			const ctx = canvas.getContext('2d');
			ctx.drawImage(bitmap, 0, 0);
			// Ignore the rounded border and surrounding message background.
			const width = Math.floor(bitmap.width / 2), height = Math.floor(bitmap.height / 2);
			const pixels = ctx.getImageData(Math.floor(bitmap.width / 4), Math.floor(bitmap.height / 4), width, height).data;
			const colors = new Map();
			for (let i = 0; i < pixels.length; i += 4) {
				const color = [pixels[i], pixels[i + 1], pixels[i + 2]].map(channel => Math.floor(channel / 8)).join(',');
				colors.set(color, (colors.get(color) ?? 0) + 1);
			}
			return 1 - Math.max(...colors.values()) / (width * height);
		}, png.toString('base64')));
	}
	check(`${label} has no empty brand panel on mobile`, () => {
		assert.ok(coverage.every(ratio => ratio > 0.01), 'Empty brand-panel interior: ' + JSON.stringify(coverage));
	});
}

async function checkWelcomeFeatures(page) {
	const reader = page.locator('.shadow-content').first();
	const headings = await reader.locator('h3').all();
	assert.equal(headings.length, 5, 'The welcome message contains five feature sections');
	for (const width of [320, 1440]) {
		await page.setViewportSize({ width, height: 812 });
		const empty = [];
		for (const [index, heading] of headings.entries()) {
			await heading.scrollIntoViewIfNeeded();
			const readable = await heading.evaluate(title => {
				if (!title.textContent.trim() || !title.checkVisibility()) return false;
				const card = title.parentElement.parentElement;
				const illustration = [...card.children].find(child => child.style.width === '300px');
				if (!illustration || !illustration.getBoundingClientRect().width) return true;
				const text = document.createTreeWalker(illustration, NodeFilter.SHOW_TEXT);
				let item;
				while ((item = text.nextNode())) {
					if (item.textContent.trim() && item.parentElement.checkVisibility()) return true;
				}
				return [...illustration.querySelectorAll('img')].some(image => image.complete && image.naturalWidth && image.checkVisibility());
			});
			if (!readable) empty.push(index + 1);
		}
		check(`all five welcome features have content without empty illustration columns at ${width}px`, () =>
			assert.deepEqual(empty, []));
	}
}

async function checkMailReadability(page, subject, label) {
	await page.getByText(subject, { exact: true }).first().click();
	const reader = page.locator('.shadow-content').first();
	await reader.waitFor({ state: 'visible' });
	for (const width of [320, 390, 1440]) {
		await page.setViewportSize({ width, height: 812 });
		await page.evaluate(async () => {
			await document.fonts.ready;
			await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		});
		const heading = await measureMailText(reader.locator('h1, h2').first());
		const copy = await measureMailText(reader.locator('p').first());
		check(`${label} heading and body remain readable at ${width}px`, () => {
			for (const [sample, font, contrast] of [[heading, 16, 3], [copy, 12, 4.5]]) {
				assert.ok(sample.visible && sample.font >= font && sample.glyphHeight >= font && sample.contrast >= contrast,
					'Rendered mail text: ' + JSON.stringify(sample));
			}
		});
	}
}

async function checkOrdinaryMailLayout(page) {
	const reader = page.locator('.shadow-content').first();
	const wasDark = await page.locator('html').evaluate(html => html.classList.contains('dark'));
	if (!wasDark) await page.locator('.theme-toggle-btn:visible').first().click();
	await page.waitForFunction(() => document.documentElement.classList.contains('dark') &&
		!document.documentElement.hasAttribute('data-theme-to'));
	await page.setViewportSize({ width: 320, height: 812 });
	// Resize events, Vue and the shell's 200 ms width transition can outlive
	// two animation frames. Wait for the actual narrow reading area; a real
	// overflow or missing table wrapper still fails within this deadline.
	await page.waitForFunction(() => {
		const body = document.querySelector('.content-html')?.shadowRoot?.querySelector('.shadow-content');
		const [wide, medium] = body?.querySelectorAll('table') || [];
		return window.innerWidth === 320 && document.documentElement.scrollWidth <= 321 &&
			wide?.parentElement.classList.contains('mail-table-scroll') && wide.parentElement.clientWidth <= 320 &&
			medium?.parentElement.classList.contains('mail-table-scroll') &&
			medium.parentElement.scrollWidth > medium.parentElement.clientWidth;
	}, null, { timeout: 10000 });
	const geometry = await reader.evaluate(body => {
		const [wide, medium] = body.querySelectorAll('table');
		const paragraph = body.querySelector('p');
		const left = paragraph.getBoundingClientRect().left;
		const scroller = wide.parentElement;
		scroller.scrollLeft = 600;
		return {
			tableWidth: wide.getBoundingClientRect().width,
			scroll: scroller.scrollLeft, scrollArea: scroller.clientWidth,
			pageWidth: document.documentElement.scrollWidth,
			textShift: paragraph.getBoundingClientRect().left - left,
			mediumScrolls: medium.parentElement.scrollWidth > medium.parentElement.clientWidth
		};
	});
	check('wide tables scroll independently without moving ordinary mobile text', () => {
		assert.ok(geometry.tableWidth >= 2500 && geometry.scroll === 600 && geometry.scrollArea <= 320 &&
			geometry.pageWidth <= 321 && Math.abs(geometry.textShift) <= 1 && geometry.mediumScrolls,
			JSON.stringify(geometry));
	});
	// Sample the actual composited pixels, including the reader's dark-mode filter.
	const png = await reader.locator('p').first().screenshot();
	if (process.env.EPOMAIL_SCREENSHOT_DIR) {
		await mkdir(process.env.EPOMAIL_SCREENSHOT_DIR, { recursive: true });
		await writeFile(join(process.env.EPOMAIL_SCREENSHOT_DIR, 'ordinary-dark-text-320.png'), png);
		await page.screenshot({ path: join(process.env.EPOMAIL_SCREENSHOT_DIR, 'ordinary-dark-320.png') });
	}
	const inkContrast = await page.evaluate(async encoded => {
		const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
		const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
		const canvas = document.createElement('canvas');
		canvas.width = bitmap.width;
		canvas.height = bitmap.height;
		const ctx = canvas.getContext('2d');
		ctx.drawImage(bitmap, 0, 0);
		const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
		const levels = [];
		const linear = channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
		for (let i = 0; i < pixels.length; i += 4) {
			levels.push(0.2126 * linear(pixels[i] / 255) + 0.7152 * linear(pixels[i + 1] / 255) +
				0.0722 * linear(pixels[i + 2] / 255));
		}
		levels.sort((a, b) => a - b);
		// The background occupies most of the paragraph. Its lightest 0.5% contains the ink.
		return (levels[Math.floor(levels.length * 0.995)] + 0.05) / (levels[Math.floor(levels.length / 2)] + 0.05);
	}, png.toString('base64'));
	check('ordinary unstyled text has readable ink on the dark-mode background', () => {
		assert.ok(inkContrast >= 4.5, 'Rendered contrast ' + inkContrast);
	});
	await page.setViewportSize({ width: 1440, height: 812 });
	await page.waitForFunction(() => {
		const body = document.querySelector('.content-html').shadowRoot.querySelector('.shadow-content');
		const medium = body.querySelectorAll('table')[1];
		return medium.parentElement === body.querySelector('p').parentElement;
	});
	if (!wasDark) {
		await page.locator('.theme-toggle-btn:visible').first().click();
		await page.waitForFunction(() => !document.documentElement.classList.contains('dark') &&
			!document.documentElement.hasAttribute('data-theme-to'));
	}
}

async function checkMailEdits(page, base) {
	// The enclosing withLocalStack owns this disposable browser and database.
	await page.goto(`${base}/mail/u/0/#inbox`, { waitUntil: 'domcontentloaded' });
	const search = page.locator('.search-box input:visible');
	const keyword = `from:admin@example.com subject:"${ordinaryMail.subject}"`;
	const response = page.waitForResponse(res => {
		const url = new URL(res.url());
		return url.pathname === '/api/email/list' && url.searchParams.get('keyword') === keyword;
	});
	await search.fill(keyword);
	await search.press('Enter');
	assert.equal((await response).status(), 200);
	const inbox = page.locator('.email-row').filter({ hasText: ordinaryMail.subject });
	await inbox.waitFor({ state: 'visible' });
	await inbox.locator('.checkbox').click();
	const selectedInbox = await page.locator('.email-row[data-checked="true"]').allTextContents();
	check('the structured sender and subject result is visible and individually selectable', () => {
		assert.equal(selectedInbox.length, 1);
		assert.ok(selectedInbox[0].includes(ordinaryMail.subject));
	});
	await search.fill('');
	await search.press('Enter');
	await page.locator('.email-row').filter({ hasText: legacyNotice.subject }).waitFor({ state: 'visible' });
	const remaining = await page.locator('.email-row[data-checked="true"]').count();
	check('clearing a search clears its selection', () => assert.equal(remaining, 0));

	await page.goto(`${base}/mail/u/0/#drafts`, { waitUntil: 'domcontentloaded' });
	const writer = page.locator('.write-box:visible');
	const body = writer.frameLocator('iframe.tox-edit-area__iframe').locator('body[contenteditable="true"]');
	const close = async () => {
		await writer.locator('.title > div:last-child').click();
		await writer.waitFor({ state: 'hidden' });
	};
	for (const subject of ['Keep draft', 'Remove draft']) {
		await page.locator('button.compose-btn:visible').click();
		await body.waitFor({ state: 'visible' });
		await writer.locator('.container > .el-input input').fill(subject);
		await body.fill(`Edited ${subject}`);
		if (subject === 'Keep draft') {
			const oldFrame = await writer.locator('iframe.tox-edit-area__iframe').elementHandle();
			const dark = await page.locator('html').evaluate(el => el.classList.contains('dark'));
			await page.emulateMedia({ colorScheme: dark ? 'light' : 'dark' });
			await oldFrame.waitForElementState('hidden');
			await oldFrame.dispose();
			await body.getByText('Edited Keep draft').waitFor({ state: 'visible' });
			const rebuiltText = await body.innerText();
			check('switching the system theme rebuilds TinyMCE with the current draft', () => {
				assert.equal(rebuiltText.trim(), 'Edited Keep draft');
			});
			await body.press('Control+End');
			await page.keyboard.type(' after rebuild');
			const chooser = page.waitForEvent('filechooser');
			await writer.locator('.att-add').click();
			await (await chooser).setFiles({ name: 'keep.txt', mimeType: 'text/plain', buffer: Buffer.from('keep') });
			await writer.getByText('keep.txt', { exact: true }).waitFor({ state: 'visible' });
		}
		await close();
		await page.locator('.email-row.draft').filter({ hasText: subject }).waitFor({ state: 'visible' });
	}
	const header = page.locator('.email-container .header-actions');
	const keep = page.locator('.email-row.draft').filter({ hasText: 'Keep draft' });
	const remove = page.locator('.email-row.draft').filter({ hasText: 'Remove draft' });
	await header.locator('.el-checkbox').click();
	await keep.locator('.checkbox').click();
	const selected = await page.locator('.email-row.draft[data-checked="true"]').allTextContents();
	check('select all followed by deselect keeps only the intended draft selected', () => {
		assert.equal(selected.length, 1);
		assert.match(selected[0], /Remove draft/);
	});
	await header.locator('.delete').click();
	await page.locator('.el-message-box__btns .el-button--primary').click();
	await remove.waitFor({ state: 'hidden' });
	await keep.waitFor({ state: 'visible' });
	await page.reload({ waitUntil: 'domcontentloaded' });
	await keep.click();
	await body.getByText('Edited Keep draft after rebuild').waitFor({ state: 'visible' });
	const drafts = await page.locator('.email-row.draft').count();
	const attachment = await writer.locator('.att-filename').innerText();
	check('the unchecked draft, its last edit and its attachment survive deletion and reload', () => {
		assert.equal(drafts, 1);
		assert.equal(attachment, 'keep.txt');
	});
	await close();
}

// Fixture writes and independent reads use the signed-in tab, not a mock or a
// second database. No session credentials leave the browser.
async function mailApi(page, route, params = {}, method = 'GET', body) {
	return page.evaluate(async ({ route, query, method, body }) => {
		const session = JSON.parse(sessionStorage.getItem('epomail_tab_identity'));
		const response = await fetch(`/api/${route}${query}`, {
			method, headers: { token: session.token, 'Content-Type': 'application/json' },
			body: JSON.stringify(body), redirect: 'error'
		});
		const result = await response.json();
		if (response.status !== 200 || result.code !== 200) {
			throw new Error(`${method} ${route}: HTTP ${response.status}, business ${result.code}`);
		}
		return result.data;
	}, { route, query: Object.keys(params).length ? '?' + new URLSearchParams(params) : '', method, body });
}

const mailRow = (page, id) => page.locator(`.email-row[data-email-id="${id}"]`);
const mailIds = list => list.map(row => row.emailId);
const sortedIds = ids => [...ids].sort((a, b) => a - b);
function assertAffected(data, ids) {
	assert.equal(data.affectedCount, ids.length);
	assert.deepEqual(sortedIds(data.affectedIds), sortedIds(ids));
}

async function renderedList(page, route, params, trigger) {
	const [response] = await Promise.all([
		page.waitForResponse(res => {
			const url = new URL(res.url());
			return url.pathname === `/api/${route}` && Object.entries(params).every(([key, value]) =>
				url.searchParams.get(key) === String(value));
		}),
		trigger()
	]);
	assert.equal(response.status(), 200, route);
	const { code, data } = await response.json();
	assert.equal(code, 200, route);
	await expectListCount(page, data.total);
	return data;
}

async function expectListCount(page, total) {
	if (total === 0) {
		await page.locator('.email-container .empty').waitFor({ state: 'visible' });
		assert.equal(await page.locator('.email-row').count(), 0);
		return;
	}
	await page.locator('.email-row').first().waitFor({ state: 'visible' });
	await page.locator('.email-container .email-count').filter({ hasText: new RegExp(`\\b${total}\\b`) }).waitFor({ state: 'visible' });
}

async function checkSearchDeltas(page, { accountId, cursor, review, spam, trashed, sent }) {
	const scope = { accountId, allReceive: 0, type: 0 };
	const search = page.locator('.search-box input:visible');
	// Use the real input debounce. Pressing Enter on global: navigates to #all;
	// keeping the inbox fixed reproduces the same eight scopes as the audit.
	for (const [keyword, expected] of [
		['is:spam', [spam]], ['is:trash', [trashed]], ['is:sent', [sent]], ['from:me', [sent]],
		['global:Budget', review], ['global: Budget', review], ['global:subject:"Budget review"', review],
		['global:is:trash', [trashed]], ['global:subject:"No such review"', []]
	]) {
		const data = await renderedList(page, 'email/list', { keyword }, () => search.fill(keyword));
		const latest = emailId => mailApi(page, 'email/latest', { ...scope, keyword, emailId, incremental: 1 });
		const batch = await latest(cursor);
		const after = await latest(expected[0] ?? cursor);
		check(`search ${keyword}: visible page, total, newest marker and incremental cursor agree`, () => {
			assert.deepEqual(mailIds(data.list), expected);
			assert.equal(data.total, expected.length);
			assert.equal(data.latestEmail.emailId, expected[0] ?? 0);
			assert.deepEqual(mailIds(batch), expected);
			assert.deepEqual(mailIds(after), [], 'a newer unrelated message must not advance the cursor');
		});
		if (expected.length) await mailRow(page, expected[0]).waitFor({ state: 'visible' });
	}
	const paged = [];
	for (let i = 0; i < review.length; i += 2) {
		const data = await mailApi(page, 'email/list', { ...scope, keyword: 'global:Budget', size: 2, emailId: paged.at(-1) || 0 });
		assert.equal(data.total, review.length);
		assert.equal(data.latestEmail.emailId, review[0]);
		paged.push(...mailIds(data.list));
	}
	check('global search pagination has no gaps, duplicates or cursor drift', () => assert.deepEqual(paged, review));
	await renderedList(page, 'email/list', { keyword: '' }, () => search.fill(''));
}

const isMailMutation = request => ['DELETE', 'PUT'].includes(request.method()) &&
	/^\/api\/(?:email\/(?:delete|restore)|allEmail\/(?:delete|batchDelete))$/.test(new URL(request.url()).pathname);

async function checkMailAction(page, name, { open, kind, ids, owner, cancel, leave, targets, beforeConfirm, afterPreview, affected = ids }) {
	const writes = [];
	const observe = request => { if (isMailMutation(request)) writes.push(request); };
	page.on('request', observe);
	try {
		await open();
		const dialog = page.locator('.mail-action-confirm');
		await dialog.waitFor({ state: 'visible' });
		const preview = await dialog.locator('[data-mail-target]').evaluateAll(rows => rows.map(row => ({
			id: Number(row.dataset.mailTarget), text: row.innerText
		})));
		const text = await dialog.innerText();
		assert.match(await dialog.locator('.mail-action-summary > strong').innerText(), new RegExp(`\\b${ids.length}\\b`), `${name}: confirmation count`);
		assert.deepEqual(sortedIds(preview.map(row => row.id)), sortedIds(ids), `${name}: confirmation targets`);
		assert.ok(preview.every(row => row.text.includes(owner)), `${name}: mailbox missing from confirmation`);
		if (kind === 'move') assert.match(text, /移入回收站|move to trash/i);
		else if (kind === 'restore') assert.match(text, /恢复|還原|restore/i);
		else {
			assert.match(text, /永久删除|永久刪除|permanent|delete forever/i);
			assert.match(text, /无法撤销|無法復原|cannot be undone|irreversible/i);
		}
		assert.equal(writes.length, 0, `${name}: wrote before confirmation`);
		const confirm = dialog.locator('.el-message-box__btns .el-button--primary');
		if (cancel || leave) {
			if (leave) {
				await leave();
				if (await confirm.isVisible()) await confirm.click();
			} else {
				await dialog.locator('.el-message-box__btns .el-button:not(.el-button--primary)').click();
			}
			await dialog.waitFor({ state: 'hidden' });
			check(name, () => assert.equal(writes.length, 0, 'unexpected mutation'));
			return;
		}
		if (afterPreview) {
			await afterPreview();
			assert.equal(writes.length, 0, 'preview may not commit the selection');
		}
		if (beforeConfirm) {
			// A concurrent restore has its own checked response, separate from this UI action.
			await beforeConfirm();
			assert.equal(writes.length, 1);
			assert.equal(new URL(writes.shift().url()).pathname, '/api/email/restore');
		}
		const [response] = await Promise.all([page.waitForResponse(res => isMailMutation(res.request())), confirm.click()]);
		await dialog.waitFor({ state: 'hidden' });
		const request = response.request();
		const { pathname, searchParams } = new URL(request.url());
		const result = await response.json();
		check(name, () => {
			assert.equal(writes.length, 1, 'one confirmation must issue one mutation');
			assert.equal(request.method(), kind === 'restore' ? 'PUT' : 'DELETE');
			if (targets) {
				assert.equal(pathname, kind === 'clear' ? '/api/allEmail/batchDelete' : '/api/allEmail/delete');
				assert.deepEqual(request.postDataJSON().targets, targets);
			} else if (kind === 'restore') {
				assert.equal(pathname, '/api/email/restore');
				const body = request.postDataJSON();
				assert.deepEqual(sortedIds(body.emailIds), sortedIds(ids));
				assert.equal(body.fromTrash, 1);
			} else {
				assert.equal(pathname, '/api/email/delete');
				assert.deepEqual(sortedIds(searchParams.get('emailIds').split(',').map(Number)), sortedIds(ids));
				assert.equal(searchParams.get('physical'), String(kind === 'permanent'));
				if (kind === 'permanent') assert.equal(searchParams.get('fromTrash'), '1');
			}
			assert.equal(response.status(), 200);
			assert.equal(result.code, 200);
			assertAffected(result.data, affected);
		});
	} finally {
		page.off('request', observe);
	}
}

async function checkAdminMail(page, base, { owner, adminMail, spam, trashed }) {
	const manage = () => page.goto(`${base}/mail/u/0/#manage/admin/mail`, { waitUntil: 'domcontentloaded' });
	const admin = 'admin@example.com';
	const absent = `missing-${randomUUID()}@example.com`;
	const mine = adminMail.emailId;
	const theirs = [trashed, spam];
	const all = [mine, ...theirs];
	const initial = await renderedList(page, 'allEmail/list', { type: 'receive' }, manage);
	check('default privacy mode exposes only the three flagged receipts to the administrator', () => {
		assert.deepEqual(mailIds(initial.list), all);
		assert.equal(initial.total, all.length);
		assert.equal(new Set(initial.list.map(mail => mail.userId)).size, 2);
		assert.equal(new Set(initial.list.map(mail => mail.accountId)).size, 2);
		assert.ok(initial.list.every(mail => mail.subject === 'Budget review'));
	});
	const filters = { userEmail: owner, accountEmail: owner };
	const search = page.locator('.search-box input:visible');
	for (const [input, query, expected] of [
		[`$user ${owner}`, { userEmail: owner }, theirs],
		[`$user ${absent}`, { userEmail: absent }, []],
		[`$to ${owner}`, { accountEmail: owner }, theirs],
		[`$to ${absent}`, { accountEmail: absent }, []],
		[`$user ${owner} $to ${owner}`, filters, theirs],
		[`$user ${admin} $to ${owner}`, { userEmail: admin, accountEmail: owner }, []],
		['', { type: 'receive' }, all]
	]) {
		const data = await renderedList(page, 'allEmail/list', query, () => search.fill(input));
		check(`admin mail ${Object.keys(query).join(' + ')}: ${expected.length} matches`, () => {
			assert.deepEqual(mailIds(data.list), expected);
			assert.equal(data.total, expected.length);
			assert.ok(data.list.every(mail => mail.userEmail === (mail.emailId === mine ? admin : owner)));
		});
	}
	const params = { type: 'receive', ...filters, size: 1 };
	const first = await mailApi(page, 'allEmail/list', params);
	const second = await mailApi(page, 'allEmail/list', { ...params, emailId: trashed });
	check('combined admin filters paginate without changing their total', () => {
		assert.deepEqual([first.total, second.total], [2, 2]);
		assert.deepEqual([mailIds(first.list), mailIds(second.list)], [[trashed], [spam]]);
	});

	const selectMine = async () => {
		await mailRow(page, trashed).waitFor({ state: 'visible' });
		await mailRow(page, mine).locator('.all-email-checkbox').click();
		const selected = await page.locator('.email-row.all-email[data-checked="true"]').evaluateAll(rows =>
			rows.map(row => Number(row.dataset.emailId)));
		check('admin selecting one receipt does not select another owner with the same subject', () => assert.deepEqual(selected, [mine]));
	};
	const action = {
		kind: 'admin', ids: [mine], owner: admin, open: () => page.getByTestId('mail-batch-delete').click(),
		targets: [{ emailId: mine, userId: adminMail.userId, accountId: adminMail.accountId }]
	};
	await selectMine();
	await checkMailAction(page, 'cancelling an admin delete sends no mutation', { ...action, cancel: true });
	assert.deepEqual(mailIds((await mailApi(page, 'allEmail/list', { type: 'receive' })).list), all);
	await checkMailAction(page, 'leaving the admin view invalidates a pending confirmation', {
		...action, leave: () => renderedList(page, 'email/list', { type: 0 }, () => page.goto(`${base}/mail/u/0/#inbox`))
	});
	const back = await renderedList(page, 'allEmail/list', { type: 'receive' }, manage);
	assert.deepEqual(mailIds(back.list), all);
	assert.equal(await page.locator('.email-row[data-checked="true"]').count(), 0);
	await selectMine();
	await checkMailAction(page, 'admin delete posts the confirmed email, owner and account only', action);
	await expectListCount(page, 2);
	await mailRow(page, mine).waitFor({ state: 'detached' });
	const refreshed = await renderedList(page, 'allEmail/list', { type: 'receive' }, () => page.reload());
	check('other-owner receipts survive admin deletion and reload', () => {
		assert.deepEqual(mailIds(refreshed.list), theirs);
		assert.equal(refreshed.total, 2);
	});
}

async function checkConversationMail(page, { owner, old, middle, newest, trashed }) {
	const message = id => page.locator(`.thread-msg-item[data-email-id="${id}"]`);
	const openMenu = id => async () => {
		await message(id).getByTestId('mail-message-more').click();
		await page.locator('[data-testid="mail-message-delete"]:visible').click();
	};
	const latest = mailRow(page, newest);
	await latest.locator('.thread-count-badge').filter({ hasText: /^\s*3\s*$/ }).click();
	await message(old).locator('.thread-collapsed-header').click();
	await message(old).getByText('First review', { exact: true }).waitFor({ state: 'visible' });
	const move = id => ({ kind: 'move', ids: [id], owner, open: openMenu(id) });
	await checkMailAction(page, 'cancelling the newest message leaves the conversation untouched', { ...move(newest), cancel: true });
	await checkMailAction(page, 'cancelling the whole conversation previews exactly its three loaded members', {
		kind: 'move', ids: [old, middle, newest], owner, cancel: true, open: () => page.getByTestId('mail-thread-delete').click()
	});
	await checkMailAction(page, 'the older message menu deletes the old ID, not the representative', move(old));
	await message(old).waitFor({ state: 'detached' });
	await latest.locator('.thread-count-badge').filter({ hasText: /^\s*2\s*$/ }).waitFor({ state: 'attached' });
	const inbox = async () => (await mailApi(page, 'email/list', { type: 0 })).list.filter(mail => mail.subject === 'Budget review');
	assert.deepEqual(mailIds(await inbox()), [newest, middle]);
	if (!await message(newest).isVisible()) await latest.click();
	await checkMailAction(page, 'the newest message menu moves only the representative', move(newest));
	await message(newest).waitFor({ state: 'detached' });
	await mailRow(page, middle).waitFor({ state: 'attached' });
	const remaining = await inbox();
	const trash = await mailApi(page, 'email/list', { folder: 'trash' });
	check('middle message survives both single-message actions; trash has only the confirmed additions', () => {
		assert.deepEqual(mailIds(remaining), [middle]);
		assert.deepEqual(mailIds(trash.list), [newest, trashed, old]);
	});
}

async function checkTrashMail(page, base, { owner, old, newest, trashed, middle }) {
	const trash = () => page.goto(`${base}/mail/u/0/#trash`, { waitUntil: 'domcontentloaded' });
	const reloadTrash = async expected => {
		const result = await renderedList(page, 'email/list', { folder: 'trash' }, () => page.reload());
		assert.deepEqual(mailIds(result.list), expected);
		assert.equal(result.total, expected.length);
	};
	const rowAction = (id, kind) => ({
		kind, owner, ids: [id], open: async () => {
			const row = mailRow(page, id);
			await row.hover();
			await row.getByTestId(`mail-row-${kind}`).click();
		}
	});
	const batch = (ids, kind) => ({
		kind, owner, ids, open: async () => {
			await mailRow(page, ids[0]).locator('.checkbox').click();
			await page.getByTestId(kind === 'restore' ? 'mail-batch-restore' : 'mail-batch-delete').click();
		}
	});
	const initial = await renderedList(page, 'email/list', { folder: 'trash' }, trash);
	assert.deepEqual(mailIds(initial.list), [newest, trashed, old]);
	await checkMailAction(page, 'cancelling a row purge leaves all three messages in trash', {
		...rowAction(newest, 'permanent'), cancel: true
	});
	await reloadTrash([newest, trashed, old]);
	await checkMailAction(page, 'single restore affects only the representative', rowAction(newest, 'restore'));
	await expectListCount(page, 2);
	await reloadTrash([trashed, old]);
	await checkMailAction(page, 'bulk restore applies to the two remaining selected messages', batch([trashed, old], 'restore'));
	await expectListCount(page, 0);
	await reloadTrash([]);
	const move = async ids => assertAffected(await mailApi(page, 'email/delete', { emailIds: ids.join(',') }, 'DELETE'), ids);
	await move([newest, trashed, old]);
	await reloadTrash([newest, trashed, old]);
	await checkMailAction(page, 'single permanent delete removes only the named row after reload', rowAction(newest, 'permanent'));
	await expectListCount(page, 2);
	await reloadTrash([trashed, old]);
	const restoreOld = async () => assertAffected(await mailApi(page, 'email/restore', {}, 'PUT', { emailIds: [old], fromTrash: 1 }), [old]);
	await checkMailAction(page, 'bulk purge excludes a concurrently restored message', {
		...batch([trashed, old], 'permanent'), beforeConfirm: restoreOld, affected: [trashed]
	});
	await page.locator('.el-message--warning').filter({ hasText: /1\s*\/\s*2/ }).waitFor({ state: 'visible' });
	await expectListCount(page, 0);
	await reloadTrash([]);
	await move([old]);
	await reloadTrash([old]);
	await checkMailAction(page, 'stale confirmation receives zero affected and refreshes instead of claiming success', {
		...rowAction(old, 'permanent'), beforeConfirm: restoreOld, affected: []
	});
	await page.locator('.el-message--warning').filter({ hasText: /未更改任何邮件|no messages|no mail/i }).waitFor({ state: 'visible' });
	await expectListCount(page, 0);
	await reloadTrash([]);
	const survivor = await mailApi(page, 'email/list', { type: 0, keyword: 'subject:"Budget review"' });
	const repeated = await mailApi(page, 'email/delete', { emailIds: [newest, trashed, old].join(','), physical: true, fromTrash: 1 }, 'DELETE');
	check('trash refresh, count and repeated purge agree with real surviving inbox IDs', () => {
		assert.deepEqual(mailIds(survivor.list), [middle, old]);
		assert.equal(survivor.total, 2);
		assertAffected(repeated, []);
	});
}

async function checkLiveSearchAndPreview(page, admin, base, { owner, deliver, markSpam }) {
	const subject = `Follow_up ${randomUUID().slice(0, 8)}`;
	const keyword = `subject:"${subject}"`;
	// Enable normal polling only for this isolated user page. No clock or
	// network substitution: observe a timer-driven request and its UI refresh.
	await mailApi(admin, 'setting/set', {}, 'PUT', { autoRefresh: 5 });
	await page.goto(`${base}/mail/u/0/#inbox`, { waitUntil: 'domcontentloaded' });
	await renderedList(page, 'email/list', { type: 0 }, () => page.reload());
	const search = page.getByTestId('mail-search');
	const empty = await renderedList(page, 'email/list', { keyword }, () => search.fill(keyword));
	assert.equal(empty.total, 0);
	const [poll, refreshed] = await Promise.all([
		page.waitForResponse(async response => {
			const url = new URL(response.url());
			if (url.pathname !== '/api/email/latest' || url.searchParams.get('keyword') !== keyword ||
				url.searchParams.get('incremental') !== '1') return false;
			return (await response.json()).data?.length > 0;
		}),
		renderedList(page, 'email/list', { keyword }, () => deliver(subject))
	]);
	const batch = await poll.json();
	const [target] = refreshed.list;
	await mailRow(page, target.emailId).waitFor({ state: 'visible' });
	check('automatic search poll from an empty cursor renders the new receipt once', () => {
		assert.equal(poll.status(), 200);
		assert.equal(batch.code, 200);
		assert.equal(refreshed.total, 1);
		assert.equal(target.subject, subject);
		assert.equal(refreshed.latestEmail.emailId, target.emailId);
		assert.deepEqual(mailIds(batch.data), [target.emailId]);
	});
	await markSpam(page, target.emailId);
	const { emailId, userId, accountId } = target;
	let arrived;
	await checkMailAction(admin, 'admin filter preview commits only its original owner-scoped snapshot', {
		kind: 'clear', ids: [emailId], owner, targets: [{ emailId, userId, accountId, accountEmail: owner }],
		open: async () => {
			await admin.getByTestId('mail-admin-clear').click();
			await admin.locator('.clear-email input').nth(1).fill(subject);
			await admin.getByTestId('mail-admin-preview').click();
		},
		afterPreview: async () => {
			await deliver(subject);
			const next = await mailApi(page, 'email/list', { keyword, type: 0 });
			assert.equal(next.total, 1);
			arrived = next.list[0].emailId;
			assert.notEqual(arrived, emailId);
			await markSpam(page, arrived);
		}
	});
	const remaining = await mailApi(admin, 'allEmail/list', { type: 'receive', subject, accountEmail: owner });
	check('the matching arrival after preview survives the confirmed purge', () => {
		assert.deepEqual(mailIds(remaining.list), [arrived]);
		assert.equal(remaining.total, 1);
	});
}

async function checkDeliveryMail(browser, admin, base) {
	const owner = `delivery-${randomUUID()}@example.com`;
	const password = `LocalDelivery-${randomUUID()}`;
	const role = (await mailApi(admin, 'role/list')).find(role => role.roleCode === 'user_base');
	assert.ok(role?.roleId);
	await mailApi(admin, 'user/add', {}, 'POST', { email: owner, password, type: role.roleId, name: 'Delivery' });
	const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } });
	try {
		const page = await context.newPage();
		const errors = [];
		page.on('pageerror', error => errors.push(error.message));
		await page.goto(`${base}/login/`, { waitUntil: 'domcontentloaded' });
		await page.locator('input[type="email"]').fill(owner);
		await page.locator('input[type="password"]').fill(password);
		const first = await renderedList(page, 'email/list', { type: 0 }, () => page.locator('button[type="submit"]').click());
		const cursor = first.latestEmail.emailId;
		const mailbox = async tab => {
			const accounts = await mailApi(tab, 'account/list');
			return (accounts.list ?? accounts)[0].accountId;
		};
		const accountId = await mailbox(page);
		const adminId = await mailbox(admin);
		const send = async (tab, accountId, to, text, subject = 'Budget review') => {
			const result = await mailApi(tab, 'email/send', {}, 'POST', {
				accountId, receiveEmail: [to], subject, content: `<p>${text}</p>`, text,
				sendType: 0, attachments: [], idempotencyKey: `delivery-${randomUUID()}`
			});
			return result[0].emailId;
		};
		for (const text of ['First review', 'Spam review', 'Trash review', 'Middle review']) await send(admin, adminId, owner, text);
		const sent = await send(page, accountId, 'admin@example.com', 'Sent review');
		await send(admin, adminId, owner, 'Latest review');
		const reviews = tab => mailApi(tab, 'email/list', { type: 0, keyword: 'subject:"Budget review"' });
		const received = await reviews(page);
		assert.equal(received.total, 5);
		const [newest, middle, trashed, spam, old] = mailIds(received.list);
		const [adminMail] = (await reviews(admin)).list;
		const markSpam = (tab, id) => mailApi(tab, 'email/spam', {}, 'PUT', { emailIds: [id], isSpam: 1 });
		await markSpam(page, spam);
		await markSpam(admin, adminMail.emailId);
		assertAffected(await mailApi(page, 'email/delete', { emailIds: trashed }, 'DELETE'), [trashed]);
		await send(admin, adminId, owner, 'Not part of this thread', 'Unrelated update');
		const delivery = { owner, accountId, adminMail, cursor, old, middle, newest, spam, trashed, sent,
			review: [newest, sent, middle, trashed, spam, old] };
		await checkSearchDeltas(page, delivery);
		await checkAdminMail(admin, base, delivery);
		await checkConversationMail(page, delivery);
		await checkTrashMail(page, base, delivery);
		await checkLiveSearchAndPreview(page, admin, base, {
			owner, markSpam, deliver: subject => send(admin, adminId, owner, 'Review changes', subject)
		});
		check('no uncaught page errors in ordinary mail delivery and deletion', () => assert.deepEqual(errors, []));
	} finally {
		await context.close();
	}
}

async function runBrowserChecks({ base, jwtSecret, addCleanup, tempDir }) {

	const init = await fetch(`${base}/api/init`, {
		method: 'POST',
		headers: { 'x-init-secret': jwtSecret }
	});
	const initBody = await init.text();
	assert.equal(init.status, 200, initBody.slice(0, 200));
	const password = (initBody.match(/Initial admin password:\s*(\S+)/) || [])[1];
	assert.ok(password, 'init did not return the one-time admin password');

	const home = join(tempDir, 'browser-home');
	await mkdir(home, { mode: 0o700 });
	const browser = await launchForLoopbackOrigin(chromium, base, {
		env: localEnvironment(home), headless: true,
		executablePath: process.env.EPOMAIL_CHROMIUM_PATH || undefined
	});
	addCleanup(() => browser.close());
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	const page = await context.newPage();

	const apiStatuses = [];
	const consoleErrors = [];
	page.on('response', res => {
		const url = res.url();
		if (url.includes('/api/')) apiStatuses.push({ url, status: res.status() });
	});
	page.on('console', msg => {
		if (msg.type() === 'error') consoleErrors.push(msg.text());
	});
	page.on('pageerror', err => consoleErrors.push(String(err)));

	// 1. Sign in through the real form.
	await page.goto(`${base}/login/`, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('input[type="email"]', { timeout: 30000 });
	await page.fill('input[type="email"]', 'admin@example.com');
	const recoveryHref = await page.locator('a[href*="/appeal/"]').first().getAttribute('href');
	check('recovery link sends only language and request type', () => {
		const url = new URL(recoveryHref);
		assert.equal(url.protocol, 'https:');
		assert.deepEqual([...url.searchParams.keys()].sort(), ['lang', 'type']);
		assert.equal(url.searchParams.get('type'), 'password');
		assert.equal(url.hash, '');
	});
	await page.fill('input[type="password"]', password);
	const listResponse = page
		.waitForResponse(res => res.url().includes('/api/email/list'), { timeout: 90000 })
		.catch(() => null);
	await page.click('button[type="submit"]');

	await page.waitForURL(/#inbox/, { timeout: 90000, waitUntil: 'domcontentloaded' });
	check('login lands on the inbox URL', () => {
		assert.match(page.url(), /\/mail\/u\/0\/#inbox/);
	});

	// 2. The mail app must have kept the session and mounted.
	const session = await page.evaluate(() => {
		const current = JSON.parse(sessionStorage.getItem('epomail_tab_identity') || 'null');
		const sessions = JSON.parse(localStorage.getItem('epo_sessions') || '[]');
		return { active: current?.status === 'active', hasToken: typeof current?.token === 'string' && current.token.length > 20,
			registered: sessions.some(row => row.sessionId === current?.sessionId && row.token === current?.token),
			globalToken: localStorage.getItem('token') };
	});
	check('session token is pinned to this tab and recorded in the account registry', () => {
		assert.equal(session.active, true);
		assert.equal(session.hasToken, true);
		assert.equal(session.registered, true);
		assert.equal(session.globalToken, null);
	});

	await page.waitForFunction(
		() => {
			const root = document.querySelector('#app');
			return Boolean(root && root.children.length > 0);
		},
		null,
		{ timeout: 90000 }
	);
	check('mail app mounts after login', () => {
		assert.match(page.url(), /#inbox/);
	});
	const listRes = await listResponse;
	check('mailbox list request succeeded during first render', () => {
		assert.ok(listRes, `no /api/email/list response observed (api calls: ${apiStatuses.map(r => `${r.status} ${r.url.split('/api/')[1]}`).join(', ')})`);
		assert.equal(listRes.status(), 200, `status ${listRes.status()}`);
	});
	check(
		'inbox route is active (no unauthorised-access redirect)',
		() => {
			assert.match(page.url(), /#inbox/);
		}
	);

	// 3. Security settings loads linked identities from the real API.
	const identitiesResponse = page
		.waitForResponse(res => res.url().includes('/api/my/oauthIdentities'), { timeout: 45000 })
		.catch(() => null);
	await page.goto(`${base}/mail/u/0/#settings/security`, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#oauthIdentities', { timeout: 45000 });
	const identitiesRes = await identitiesResponse;
	check('linked third-party accounts section renders', () => {
		assert.ok(identitiesRes, `no /api/my/oauthIdentities request observed (api calls: ${apiStatuses.map(r => `${r.status} ${r.url.split('/api/')[1]}`).join(', ')})`);
		assert.equal(identitiesRes.status(), 200, `status ${identitiesRes.status()}`);
	});
	const identityText = await page.locator('#oauthIdentities').innerText();
	check('linked accounts list shows at least one provider row', () => {
		assert.ok(identityText.trim().length > 0, 'section is empty');
	});

	// 3b. A provider bind returns to the account slot with the one-time claim
	// inside the fragment. The settings page must spend it and scrub the URL.
	const bindComplete = page.route('**/api/my/oauthIdentities/bind/complete', route =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ code: 200, data: { bound: true } })
		})
	);
	await bindComplete;
	const bindRequestPromise = page.waitForRequest(
		req => req.url().includes('/api/my/oauthIdentities/bind/complete') && req.method() === 'POST',
		{ timeout: 45000 }
	);
	// A provider return loads a new document; a hash-only navigation can let
	// the current router normalize the callback before the reload sees it.
	await page.goto('about:blank');
	await page.goto(
		`${base}/mail/u/0/#settings/security?oauth_bind=linked&oauth_link=browser-e2e-claim`,
		{ waitUntil: 'domcontentloaded' }
	);
	const bindRequest = await bindRequestPromise;
	await page.waitForURL(/\/login\//, { timeout: 45000 });
	check('settings bind return consumes the claim from the fragment', () => {
		assert.equal(JSON.parse(bindRequest.postData() || '{}').token, 'browser-e2e-claim');
		assert.doesNotMatch(page.url(), /oauth_link/, 'claim must be scrubbed from the address bar');
	});
	await page.unroute('**/api/my/oauthIdentities/bind/complete');
	await page.fill('input[type="email"]', 'admin@example.com');
	await page.fill('input[type="password"]', password);
	await Promise.all([
		page.waitForResponse(res => new URL(res.url()).pathname === '/api/email/list' && res.status() === 200, { timeout: 90000 }),
		page.click('button[type="submit"]')
	]);
	check('successful identity binding requires a new sign-in before mailbox actions', () => {
		assert.match(page.url(), /#inbox/);
	});

	await sendReaderFixtures(page);
	await checkMailEdits(page, base);
	// The mobile app must authenticate and render real mail, not an error or login shell.
	const phone = await browser.newContext({ locale: 'zh-CN', viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
	const mobile = await phone.newPage();
	await mobile.goto(`${base}/login/`, { waitUntil: 'domcontentloaded' });
	await mobile.locator('input[type="email"]').fill('admin@example.com');
	await mobile.locator('input[type="password"]').fill(password);
	const [mobileList] = await Promise.all([
		mobile.waitForResponse(res => new URL(res.url()).pathname === '/api/email/list', { timeout: 90000 }),
		mobile.locator('button[type="submit"]').click()
	]);
	await mobile.waitForURL(/\/mail\/u\/0\/#inbox/, { timeout: 90000, waitUntil: 'domcontentloaded' });
	const mobileBody = await mobileList.json();
	check('mobile login opens the authenticated inbox at 375px', () => {
		assert.equal(mobileList.status(), 200);
		assert.equal(mobileBody.code, 200);
	});
	await mobile.evaluate(() => document.fonts.ready);
	const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	check('inbox has no horizontal overflow at 375px', () => {
		assert.ok(overflow <= 1, `scrollWidth exceeds viewport by ${overflow}px`);
	});
	for (const width of [375, 320, 390]) {
		await mobile.setViewportSize({ width, height: 812 });
		await mobile.locator('.mode-tag span').waitFor({ state: 'visible' });
		const clipped = await mobile.locator('.custom-footer').evaluate(footer => {
			const box = footer.getBoundingClientRect();
			const problems = [];
			for (const selector of ['.mode-tag span', '.audit-status-tag span']) {
				const label = footer.querySelector(selector);
				if (!label?.textContent.trim()) {
					problems.push(selector + ' missing text');
					continue;
				}
				const text = document.createRange();
				text.selectNodeContents(label);
				const lines = [...text.getClientRects()];
				if (!lines.length || lines.some(line => !line.width || !line.height ||
					line.left < Math.max(0, box.left) - 1 || line.right > Math.min(innerWidth, box.right) + 1 ||
					line.top < Math.max(0, box.top) - 1 || line.bottom > Math.min(innerHeight, box.bottom) + 1)) {
					problems.push(selector + ' clipped');
				}
			}
			const compose = document.querySelector('.compose-fab');
			if (!compose?.getAttribute('aria-label')?.trim()) problems.push('compose button missing accessible name');
			else if (compose.getBoundingClientRect().bottom > box.top + 1) problems.push('compose overlaps footer');
			return problems;
		});
		check(`privacy and audit labels fit the mobile footer at ${width}px`, () => assert.deepEqual(clipped, []));
	}
	const messages = mobileBody.data.list;
	const welcome = messages.find(mail => /欢迎来到|歡迎來到|Welcome to/i.test(mail.subject));
	assert.ok(welcome?.subject, 'Expected an actual system welcome in the inbox');
	assert.ok(messages.some(mail => mail.subject === legacyNotice.subject), 'Expected the stored notice in the inbox');
	let trackerRequests = 0;
	await mobile.route('https://tracker.invalid/**', route => {
		trackerRequests++;
		return route.abort();
	});
	await checkMailReadability(mobile, ordinaryMail.subject, 'ordinary mail');
	if (process.env.EPOMAIL_SCREENSHOT_DIR) {
		const fs = await import('node:fs/promises');
		const path = await import('node:path');
		await fs.mkdir(process.env.EPOMAIL_SCREENSHOT_DIR, { recursive: true });
		await mobile.setViewportSize({ width: 390, height: 844 });
		await mobile.screenshot({ path: path.join(process.env.EPOMAIL_SCREENSHOT_DIR, 'ordinary-light-390.png') });
	}
	await checkOrdinaryMailLayout(mobile);
	const untrustedSvg = await mobile.locator('.shadow-content svg').count();
	check('reading ordinary mail preserves remote image privacy and strips embedded SVG', () => {
		assert.equal(trackerRequests, 0);
		assert.equal(untrustedSvg, 0);
	});
	await Promise.all([
		mobile.waitForRequest('https://tracker.invalid/**'),
		mobile.locator('.remote-images-button').click()
	]);
	await mobile.waitForFunction(() => document.querySelector('.remote-images-button') === null);
	check('authorizing remote images loads the image for that message only', () => {
		assert.equal(trackerRequests, 1);
	});
	if (process.env.EPOMAIL_SCREENSHOT_DIR) {
		const path = await import('node:path');
		await mobile.setViewportSize({ width: 1440, height: 900 });
		await mobile.screenshot({ path: path.join(process.env.EPOMAIL_SCREENSHOT_DIR, 'ordinary-light-1440.png') });
	}
	await mobile.goto(`${base}/mail/u/0/#inbox`, { waitUntil: 'domcontentloaded' });
	await checkMailReadability(mobile, welcome.subject, 'system welcome');
	await checkWelcomeEmblem(mobile, 'system welcome');
	await checkWelcomeFeatures(mobile);
	if (process.env.EPOMAIL_SCREENSHOT_DIR) {
		const path = await import('node:path');
		await mobile.setViewportSize({ width: 320, height: 812 });
		await mobile.screenshot({ path: path.join(process.env.EPOMAIL_SCREENSHOT_DIR, 'welcome-light-320.png') });
		await mobile.setViewportSize({ width: 1440, height: 900 });
		await mobile.screenshot({ path: path.join(process.env.EPOMAIL_SCREENSHOT_DIR, 'welcome-light-1440.png') });
	}
	await mobile.goto(`${base}/mail/u/0/#inbox`, { waitUntil: 'domcontentloaded' });
	await checkMailReadability(mobile, legacyNotice.subject, 'stored official notice');
	await checkWelcomeEmblem(mobile, 'stored official notice');
	await phone.close();

	await checkDeliveryMail(browser, page, base);

	// 5. Expired session is forced back to the login app.
	await page.evaluate(() => localStorage.clear());
	await page.goto(`${base}/mail/u/0/#inbox`, { waitUntil: 'domcontentloaded' });
	await page.waitForURL(/\/login\//, { timeout: 45000, waitUntil: 'commit' });
	check('missing token redirects to /login/', () => {
		assert.match(page.url(), /\/login\//);
	});

	check('no uncaught page errors', () => {
		const serious = consoleErrors.filter(text =>
			!/favicon|net::ERR_|Failed to load resource|STATUS_BREAKPOINT|401 \(Unauthorized\)/i.test(text)
		);
		assert.deepEqual(serious, [], serious.join(' | '));
	});

}

try {
	await withLocalStack(runBrowserChecks);
	console.log(results.join('\n'));
	console.log(`\n${results.length}/${results.length} browser checks passed (cleanup complete)`);
} catch (err) {
	if (results.length) console.log(results.join('\n'));
	console.error(`\nFAILED: ${err.message}`);
	for (const cause of err.errors || []) {
		console.error(cause.stack?.split('\n').filter(line => line.includes('fullstack-browser-e2e.mjs')).join('\n'));
	}
	process.exitCode = 1;
}
