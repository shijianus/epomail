import { computed, nextTick, onScopeDispose, reactive, shallowRef, watch } from 'vue';
import { signObjectUrls } from '@/request/object.js';
import { useAccountStore } from '@/store/account.js';
import { useSettingStore } from '@/store/setting.js';
import { cvtR2Url, toOssDomain } from '@/utils/convert.js';
import { resolveTabSession, tabSession } from '@/utils/tab-session.js';

const BATCH_SIZE = 200;
const RENEW_BEFORE = 30_000;
const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
// Walk only resource positions. Parsing and serializing the whole document would
// normalize quoted mail (entities, whitespace, quoting and code samples).
const HTML_TOKEN = /<!--[\s\S]*?(?:-->|$)|<(script|textarea|title|style)\b((?:[^"'<>]|"[^"]*"|'[^']*')*>)(([\s\S]*?)(<\/\1\s*>|$))|<[a-z][\w:-]*(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
const ATTRIBUTE = /(\s+)([^\s"'=<>/]+)(\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g;
const CSS_TOKEN = /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(\burl\(\s*)(["']?)([^"'()\s]+)\2(\s*\))/gi;
const RESOURCE = /^(?:{{domain}}|\/(?:oss\/)?)?(attachments\/[A-Za-z0-9._/-]+)(?:\?[^"'()<>\s]*)?$/i;

// In style attributes (not <style> blocks), HTML decodes quote entities before
// CSS sees them. Only URL contents are replaced; retain each original delimiter.
function styleAttribute(value, css) {
	if (!value.includes('&')) return css(value);
	const quotes = [];
	const decoded = value.replace(/(["'])|&(quot|#0*34|#x0*22);|&(?:apos|#0*39|#x0*27);/gi, (raw, literal, double) => {
		quotes.push(raw);
		return literal || (double ? '"' : "'");
	});
	let index = 0;
	return css(decoded).replace(/["']/g, () => quotes[index++]);
}

function mapAttachmentUrls(content, map) {
	const resource = value => {
		const match = RESOURCE.exec(value);
		return match ? map(match[1], value) : value;
	};
	const css = text => text.replace(CSS_TOKEN, (token, open, quote, value, close) =>
		open ? open + quote + resource(value) + quote + close : token);
	const attributes = tag => tag.replace(ATTRIBUTE, (attr, space, name, equals, double, single, bare) => {
		const value = double ?? single ?? bare;
		const quote = double != null ? '"' : single != null ? "'" : '';
		if (/^style$/i.test(name)) return space + name + equals + quote + styleAttribute(value, css) + quote;
		if (!/^(src|href|poster|background)$/i.test(name)) return attr;
		return space + name + equals + quote + resource(value) + quote;
	});
	return content.replace(HTML_TOKEN, (token, raw, start, rest, body, end) => {
		if (token.startsWith('<!--')) return token;
		if (!raw) return attributes(token);
		return attributes('<' + raw + start) + (raw.toLowerCase() === 'style' ? css(body) + end : rest);
	});
}

function publicImages(content, domain) {
	return mapAttachmentUrls(content, (_, url) => url.replace(/^{{domain}}/, domain + '/'));
}
const keyOf = item => typeof item === 'string' ? item : item?.key;

function collectAttachmentKeys(messages, includeContent = true) {
	const keys = new Set();
	for (const message of messages || []) {
		if (includeContent && typeof message?.content === 'string') {
			mapAttachmentUrls(message.content, (key, url) => {
				keys.add(key);
				return url;
			});
		}
		for (const attachment of message?.attList || []) {
			if (typeof attachment?.key === 'string' && attachment.key.startsWith('attachments/')) keys.add(attachment.key);
		}
	}
	return [...keys].sort();
}

// Reply and forward editors need the same batch limit as the reader. One
// unavailable batch must not discard the rest of the quoted message.
export async function formatQuotedImages(content, domain, current) {
	if (!content) return '';
	if (domain) return publicImages(content, domain);
	const keys = collectAttachmentKeys([{ content }]);
	const urls = new Map();
	for (let i = 0; i < keys.length && current(); i += BATCH_SIZE) {
		const batch = keys.slice(i, i + BATCH_SIZE);
		try {
			const response = await signObjectUrls(batch);
			for (const key of batch) {
				const url = response?.urls?.[key];
				if (url?.startsWith(`/oss/${key}?`)) urls.set(key, url);
			}
		} catch { /* Retain the text and any other available images. */ }
	}
	if (!current()) return '';
	return mapAttachmentUrls(content, key => urls.get(key) || '');
}

// A reader is keyed by emailId. Reselecting it may replace the whole object
// without mounting a new reader. Never adopt another message on the way out.
export function useReaderAttachments(getEmail, getThread, onSwitch) {
	const initial = getEmail();
	const id = initial?.emailId;
	const selection = computed(() => {
		const current = getEmail();
		const same = id == null ? current === initial : current?.emailId === id;
		return same ? current : null;
	});
	const threadMessages = computed(() => selection.value ? getThread(selection.value) : []);
	return { threadMessages, ...useMailboxAttachments(() => threadMessages.value, onSwitch, selection) };
}

// Pin each view to its tab session and mailbox, including changes from other tabs.
export function useMailboxAttachments(getMessages, onSwitch, selection) {
	const accounts = useAccountStore();
	const session = shallowRef(resolveTabSession()?.sessionId);
	const update = () => { session.value = resolveTabSession()?.sessionId; };
	const unsubscribe = tabSession.subscribe(update);
	window.addEventListener('storage', update);
	onScopeDispose(() => {
		unsubscribe();
		window.removeEventListener('storage', update);
	});
	// Keep a stable scope until the tab, account or selected object changes.
	const scope = computed(() => {
		if (!session.value || (selection && !selection.value)) return null;
		return [session.value, accounts.currentAccountId, selection?.value];
	});
	if (onSwitch) watch(scope, onSwitch, { flush: 'sync' });
	return useAttachmentUrls(getMessages, () => scope.value);
}

export function useAttachmentUrls(getMessages, getScope = () => true) {
	const settingStore = useSettingStore();
	const publicDomain = computed(() => toOssDomain(settingStore.settings?.r2Domain));
	// In public mode only API attachment records are trusted, never sender HTML.
	const keys = computed(() => collectAttachmentKeys(getMessages(), !publicDomain.value));
	const messageIds = () => JSON.stringify((getMessages() || []).map(m => m?.emailId ?? m?.hash));
	const entries = reactive(new Map());
	const downloads = new Map();
	let queue = Promise.resolve();
	let timer;
	let disposed = false;

	function reset() {
		clearTimeout(timer);
		queue = Promise.resolve();
		for (const entry of entries.values()) entry.read?.abort();
		entries.clear();
		for (const url of downloads.keys()) revokeDownload(url);
	}

	function scheduleRenewal() {
		clearTimeout(timer);
		let next = Infinity;
		for (const entry of entries.values()) {
			if (entry.expires && !entry.pending) next = Math.min(next, entry.expires);
		}
		if (!Number.isFinite(next)) return;
		timer = setTimeout(wake, Math.max(1000, next - Date.now() - RENEW_BEFORE));
	}

	// Reserve every key before starting the first batch. A removed/re-added key
	// gets a new entry, so even an out-of-order response for the same key is stale.
	async function signBatch(batch) {
		const active = batch.filter(([key, entry]) => entries.get(key) === entry);
		if (!active.length) return;
		let urls;
		try {
			urls = (await signObjectUrls(active.map(([key]) => key)))?.urls;
		} catch { /* Record failures per key and continue with the next batch. */ }
		for (const [key, entry] of active) {
			if (entries.get(key) !== entry) continue;
			const url = urls?.[key];
			const expires = typeof url === 'string' && url.startsWith(`/oss/${key}?`)
				? Number(new URLSearchParams(url.split('?')[1]).get('exp')) * 1000 : 0;
			const valid = Number.isSafeInteger(expires) && expires > Date.now();
			Object.assign(entry, { url: valid ? url : '', expires: valid ? expires : 0, failed: !valid, pending: null });
		}
	}

	function request(requested) {
		const jobs = new Set();
		const missing = [];
		for (const key of requested) {
			const entry = entries.get(key);
			if (!entry) continue;
			if (entry.pending) jobs.add(entry.pending);
			else if (entry.expires <= Date.now() + RENEW_BEFORE) {
				if (entry.prepared) {
					revokeDownload(entry.prepared);
					entry.prepared = null;
				}
				missing.push([key, entry]);
			}
		}
		for (let i = 0; i < missing.length; i += BATCH_SIZE) {
			const batch = missing.slice(i, i + BATCH_SIZE);
			const job = queue.then(() => signBatch(batch));
			queue = job;
			jobs.add(job);
			for (const [, entry] of batch) entry.pending = job;
			job.then(() => { if (queue === job) scheduleRenewal(); });
		}
		return Promise.all(jobs);
	}

	function refreshAttachments() {
		return request(entries.keys());
	}

	function wake() {
		if (globalThis.document?.visibilityState !== 'hidden') refreshAttachments();
	}

	watch([getScope, publicDomain, messageIds, keys], ([scope, domain, ids, current], [oldScope, oldDomain, oldIds]) => {
		if (scope !== oldScope || domain !== oldDomain || ids !== oldIds) reset();
		if (!scope || domain) return;
		const wanted = new Set(current);
		for (const [key, entry] of entries) {
			if (wanted.has(key)) continue;
			entry.read?.abort();
			if (entry.prepared) revokeDownload(entry.prepared);
			entries.delete(key);
		}
		for (const key of current) {
			if (!entries.has(key)) entries.set(key, { url: '', expires: 0 });
		}
		scheduleRenewal();
		refreshAttachments();
	}, { immediate: true, flush: 'sync' });
	globalThis.document?.addEventListener('visibilitychange', wake);
	globalThis.window?.addEventListener('pageshow', wake);
	globalThis.window?.addEventListener('focus', wake);
	onScopeDispose(() => {
		disposed = true;
		globalThis.document?.removeEventListener('visibilitychange', wake);
		globalThis.window?.removeEventListener('pageshow', wake);
		globalThis.window?.removeEventListener('focus', wake);
		reset();
	});

	function attachmentUrl(item) {
		const key = keyOf(item);
		if (!key || disposed || !getScope()) return '';
		if (publicDomain.value) return cvtR2Url(key);
		const entry = entries.get(key);
		return entry?.expires > Date.now() ? entry.url : '';
	}

	function attachmentState(item) {
		const entry = entries.get(keyOf(item));
		if (entry?.pending || entry?.read) return 'loading';
		return entry?.failed ? 'failed' : 'ready';
	}

	function invalidate(entry) {
		Object.assign(entry, { url: '', expires: 0, failed: true });
	}

	// A private GET can fail even with a locally fresh URL. Retry it once with
	// a new signature, then leave the user's action available for manual retry.
	async function readAttachment(item, consume) {
		const key = keyOf(item);
		const entry = entries.get(key);
		if (!entry || entry.read) return;
		const controller = new AbortController();
		entry.read = controller;
		const { signal } = controller;
		try {
			for (let attempt = 0; attempt < 2; attempt++) {
				await request([key]);
				if (signal.aborted) return;
				const url = attachmentUrl(key);
				if (!url) return;
				try {
					const response = await fetch(url, { signal, credentials: 'same-origin' });
					if (signal.aborted) return;
					if (!attempt && [403, 404].includes(response.status)) {
						if (entry.url === url) invalidate(entry);
						continue;
					}
					if (!response.ok || /^(text\/html|application\/(json|problem\+json))\b/i.test(response.headers.get('Content-Type'))) {
						throw new Error('Object unavailable');
					}
					const blob = await response.blob();
					if (signal.aborted) return;
					if (entry.url !== url || entry.expires <= Date.now()) continue;
					consume(blob);
				} catch {
					if (!signal.aborted && entry.url === url) invalidate(entry);
				}
				return;
			}
		} finally {
			entry.read = null;
		}
	}

	function revokeDownload(url) {
		clearTimeout(downloads.get(url));
		downloads.delete(url);
		URL.revokeObjectURL(url);
	}

	function downloadUrl(item) {
		return publicDomain.value ? attachmentUrl(item) : entries.get(keyOf(item))?.prepared;
	}

	function downloadAttachment(item, event) {
		if (publicDomain.value && attachmentUrl(item)) return; // Keep native public links.
		const entry = entries.get(keyOf(item));
		if (entry?.prepared && event?.currentTarget.href === entry.prepared && entry.expires > Date.now()) {
			entry.prepared = null;
			return;
		}
		event?.preventDefault();
		return readAttachment(item, blob => {
			const url = URL.createObjectURL(blob);
			downloads.set(url, setTimeout(() => {
				if (entry.prepared === url) entry.prepared = null;
				revokeDownload(url);
			}, 60_000));
			// A slow fetch can outlast the trusted gesture required by WebKit.
			if (navigator.userActivation?.isActive === false) {
				entry.prepared = url;
				return;
			}
			const link = document.createElement('a');
			link.href = url;
			link.download = item.filename || '';
			document.body.append(link);
			try { link.click(); } finally { link.remove(); }
		});
	}

	function formatImage(content) {
		content = content || '';
		if (publicDomain.value) return publicImages(content, publicDomain.value);
		return mapAttachmentUrls(content, key => attachmentUrl(key) || TRANSPARENT_PIXEL);
	}

	// Image errors do not cross ShadowHtml's shadow boundary. Listen only for
	// matching current signed URLs, never for sender-provided remote images.
	function imageError({ target }) {
		if (target.tagName !== 'IMG') return;
		const url = new URL(target.src, document.baseURI);
		if (url.origin !== location.origin) return;
		const entry = entries.get(url.pathname.slice('/oss/'.length));
		if (entry?.url === url.pathname + url.search) invalidate(entry);
	}
	const vAttachmentImages = {
		mounted(el) {
			nextTick(() => {
				if (el.isConnected) el.querySelector('.content-html')?.shadowRoot?.addEventListener('error', imageError, { capture: true });
			});
		},
		beforeUnmount(el) {
			el.querySelector('.content-html')?.shadowRoot?.removeEventListener('error', imageError, { capture: true });
		}
	};
	const trustedImageUrls = computed(() => keys.value.map(attachmentUrl).filter(Boolean));
	const hasFailures = computed(() => [...entries.values()].some(entry => entry.failed));
	const failedImages = content => hasFailures.value && collectAttachmentKeys([{ content }]).some(key => attachmentState(key) === 'failed');
	return { formatImage, attachmentUrl, trustedImageUrls, refreshAttachments, attachmentState, readAttachment,
		downloadAttachment, downloadUrl, failedImages, vAttachmentImages, publicDomain };
}
