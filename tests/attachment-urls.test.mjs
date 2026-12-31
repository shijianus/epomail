import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createRequire, registerHooks } from 'node:module';
import test from 'node:test';

// Run the real composable with Vue's effect scope and the release domain converter.
// No Vite server, browser, persistent storage or network requests are needed.
const { effectScope, reactive, ref } = createRequire(new URL('../mail-vue/package.json', import.meta.url))('vue');
const fixture = 'data:text/javascript,' + encodeURIComponent(`
  export const api = {};
  export const useSettingStore = () => api.store;
  export const useAccountStore = () => api.accounts;
  export const signObjectUrls = keys => api.sign(keys);
  export const resolveTabSession = () => api.session;
  export const tabSession = { subscribe(fn) { api.update = fn; return () => delete api.update; } };
`);
const { api } = await import(fixture);
const hooks = registerHooks({
  resolve(id, context, resolve) {
    if (id === '@/utils/convert.js') return { shortCircuit: true, url: new URL('../mail-vue/src/utils/convert.js', import.meta.url).href };
    if (id.startsWith('@/')) return { shortCircuit: true, url: fixture };
    return resolve(id, context);
  }
});
let useAttachmentUrls, useMailboxAttachments, useReaderAttachments, formatQuotedImages;
try {
  ({ useAttachmentUrls, useMailboxAttachments, useReaderAttachments, formatQuotedImages } = await import('../mail-vue/src/utils/attachment-urls.js'));
} finally { hooks.deregister(); }

const flush = () => new Promise(resolve => setImmediate(resolve));
const key = 'attachments/file.png';
const file = { key, filename: 'photo.png' };
const html = `<img src="{{domain}}${key}"><img src="/attachments/folder/inline.png">`;
const signed = (keys, id, ttl = 3600) => ({ urls: Object.fromEntries(keys.map(k => [k,
  `/oss/${k}?v=2&exp=${Math.floor(Date.now()/1000) + ttl}&uid=7&sig=test-${id}`])) });

function check(name, run) {
  test(name, async t => {
    const scope = effectScope();
    const calls = [], timers = new Map();
    const messages = ref([{ emailId: 1, attList: [file] }]);
    const clock = { now: 1_800_000_000_000 };
    const settings = reactive({ r2Domain: '' });
    const globals = {
      document: Object.assign(new EventTarget(), { visibilityState: 'visible', baseURI: 'https://mail.example.test/' }),
      location: new URL('https://mail.example.test/'), window: new EventTarget()
    };
    const original = Object.getOwnPropertyDescriptors(globalThis);
    const open = (use = useAttachmentUrls) => scope.run(() => use(() => messages.value));
    try {
      Object.assign(globalThis, globals);
      api.store = { settings };
      api.accounts = reactive({ currentAccountId: 1 });
      api.session = { sessionId: 'first' };
      api.sign = keys => {
        calls.push(keys);
        return api.respond ? api.respond(keys, calls.length) : signed(keys, calls.length);
      };
      t.mock.method(Date, 'now', () => clock.now);
      t.mock.method(globalThis, 'setTimeout', (fn, delay) => {
        const timer = { delay, fire() { timers.delete(timer); fn(); } };
        timers.set(timer, delay);
        return timer;
      });
      t.mock.method(globalThis, 'clearTimeout', timer => timers.delete(timer));
      t.mock.method(globalThis, 'fetch', (...args) => api.fetch(...args));
      await run({ open, calls, clock, timers, settings, messages, scope, t });
      scope.stop();
      await flush();
      assert.equal(timers.size, 0, 'no pending timers after unmount');
      assert.equal(api.update, undefined);
      assert.equal(getEventListeners(document, 'visibilitychange').length, 0);
      for (const type of ['pageshow', 'focus', 'storage']) assert.equal(getEventListeners(window, type).length, 0);
    } finally {
      scope.stop();
      t.mock.restoreAll();
      for (const name of Object.keys(globals)) {
        if (original[name]) Object.defineProperty(globalThis, name, original[name]);
        else delete globalThis[name];
      }
      for (const name of Object.keys(api)) delete api[name];
    }
  });
}

check('quoted and displayed mail keep ordinary paths while resolving only resources', async ({ open, calls, messages }) => {
  const text = `<p>See attachments/report.pdf for details</p><p>"/attachments/notes.txt" (${key})</p>`;
  const body = `${text}<img src="/${key}"><a href='attachments/doc.pdf'>doc</a>`;
  api.respond = () => ({ urls: {} });
  assert.equal(await formatQuotedImages(body, '', () => true), `${text}<img src=""><a href=''>doc</a>`);
  messages.value = [{ content: body }];
  const urls = open();
  await flush();
  assert.ok(urls.formatImage(body).startsWith(text));
  assert.deepEqual(calls, [['attachments/doc.pdf', key], ['attachments/doc.pdf', key]]);
});

check('quoted and displayed code samples stay byte-identical in private and public mail', async ({ open, calls, messages, settings }) => {
  const literal = `<pre><code>url(attachments/example.png)</code></pre>\r\n` +
    `<p>url('/oss/attachments/notes.txt?x=1') &lt;img src="attachments/demo.png"&gt; {{domain}}${key}</p>` +
    `<span title="quoted src='attachments/notes.txt' and url(attachments/path)">正文</span>` +
    `<!-- <img src="attachments/comment.png"> --><textarea>url(attachments/code.png)</textarea>`;
  api.respond = () => ({ urls: {} });
  assert.equal(await formatQuotedImages(literal, '', () => true), literal);
  assert.equal(await formatQuotedImages(literal, 'https://cdn.example.test', () => true), literal);
  messages.value = [{ content: literal }];
  const urls = open();
  await flush();
  assert.equal(urls.formatImage(literal), literal);
  settings.r2Domain = 'https://cdn.example.test';
  assert.equal(urls.formatImage(literal), literal);
  assert.deepEqual(calls, []);
});

check('HTML-encoded CSS quotes preserve generated code and still delimit real resource URLs', async ({ open, calls, messages, settings }) => {
  const literal = `<pre><code>url(attachments/example.png)</code></pre>\r\n` +
    `<code style="--sample:&quot;url(attachments/literal.png)&quot;;--path:&#39;url({{domain}}attachments/demo.png)&#39;">` +
    `&lt;img src=&quot;attachments/source.png&quot;&gt;</code>`;
  const body = literal + `<div style="background-image:url(&quot;{{domain}}${key}&quot;)"></div>`;
  const quote = await formatQuotedImages(body, '', () => true);
  assert.deepEqual(calls, [[key]]);
  assert.equal(quote, body.replace(`{{domain}}${key}`, signed([key], 1).urls[key]));
  messages.value = [{ content: body }];
  const urls = open();
  await urls.refreshAttachments();
  assert.deepEqual(calls, [[key], [key]]);
  assert.equal(urls.formatImage(body), body.replace(`{{domain}}${key}`, signed([key], 2).urls[key]));
  settings.r2Domain = 'https://cdn.example.test';
  const expected = body.replace(`{{domain}}${key}`, `${settings.r2Domain}/${key}`);
  assert.equal(urls.formatImage(body), expected);
  assert.equal(await formatQuotedImages(body, settings.r2Domain, () => true), expected);
});

check('only real CSS and resource attributes participate in attachment signing', async ({ open, calls, messages }) => {
  const css = `<style>.a{background:url('/oss/${key}?exp=1&sig=old')} .b:after{content:"url(attachments/code)"}</style>`;
  const div = `<div title="a > b" style="background: url( {{domain}}${key} )" data-src="attachments/unused.png">`;
  const image = `<img alt="example" src=/attachments/file.png><p>url(${key})</p></div>`;
  const source = css + div + image;
  const quote = await formatQuotedImages(source, '', () => true);
  assert.deepEqual(calls, [[key]]);
  assert.equal(quote.match(/sig=test-1/g)?.length, 3);
  assert.ok(quote.includes(`content:"url(attachments/code)"`));
  assert.ok(quote.endsWith(`<p>url(${key})</p></div>`));
  assert.doesNotMatch(quote, /sig=old/);
  messages.value = [{ content: source }];
  const urls = open();
  await flush();
  assert.deepEqual(calls, [[key], [key]]);
  assert.equal(urls.formatImage(source), quote.replaceAll('test-1', 'test-2'));
});

check('quoted replies and forwards sign 201 unique images, and abandon the next batch on close', async ({ calls }) => {
  const quote = Array.from({ length: 201 }, (_, i) => `<img src="{{domain}}attachments/img-${i}.png">`).join('');
  const quoted = await formatQuotedImages(quote, '', () => true);
  assert.deepEqual(calls.map(keys => keys.length), [200, 1]);
  assert.equal(quoted.match(/src="\/oss\/attachments\//g).length, 201);
  assert.doesNotMatch(quoted, /\{\{domain\}\}|src=""/);
  const stale = await formatQuotedImages(quote, '', () => calls.length === 2);
  assert.equal(stale, '');
  assert.deepEqual(calls.map(keys => keys.length), [200, 1, 200]);
});

check('a failed middle quote batch leaves code intact and keeps the other 201 unique images', async ({ calls }) => {
  const sample = `<pre><code>url(attachments/example.png)</code></pre>\r\n`;
  const keys = Array.from({ length: 401 }, (_, i) => `attachments/${i + 100}.png`);
  const images = keys.map(key => `<img src="{{domain}}${key}">`).join('');
  api.respond = (batch, n) => {
    if (n === 2) throw new Error('offline');
    return signed(batch, n);
  };
  const result = await formatQuotedImages(sample + images + images + sample, '', () => true);
  assert.deepEqual(calls.map(batch => batch.length), [200, 200, 1]);
  assert.deepEqual(calls.flat(), keys);
  const expected = keys.map((key, i) => {
    const url = i < 200 ? signed([key], 1).urls[key] : i === 400 ? signed([key], 3).urls[key] : '';
    return `<img src="${url}">`;
  }).join('');
  assert.equal(result, sample + expected + expected + sample);
});

for (const count of [0, 1, 199, 200, 201, 401]) {
  check(`deduplicates ${count} keys and limits every batch to 200`, async ({ open, calls, messages }) => {
    const keys = Array.from({ length: count }, (_, i) => `attachments/${String(i).padStart(3, '0')}`);
    messages.value = [{ attList: [...keys, ...keys].map(key => ({ key })), content: count ? `<img src="${keys[0]}">` : '' }];
    const urls = open();
    await Promise.all([urls.refreshAttachments(), urls.refreshAttachments()]);
    assert.equal(calls.length, Math.ceil(count / 200));
    assert.ok(calls.every(batch => batch.length <= 200));
    assert.deepEqual(calls.flat(), keys);
    assert.equal(urls.trustedImageUrls.value.length, count);
  });
}

check('a failed middle batch, missing keys and expired responses retry without re-signing successes', async ({ open, calls, messages }) => {
  const keys = Array.from({ length: 401 }, (_, i) => `attachments/${i + 100}`);
  messages.value = [{ attList: keys.map(key => ({ key })) }];
  api.respond = (batch, n) => {
    if (n === 2) throw new Error('offline');
    if (n === 3) return signed(batch, n, -1);
    return signed([...batch.slice(1), keys[400], key], n);
  };
  const urls = open();
  await urls.refreshAttachments();
  assert.equal(urls.trustedImageUrls.value.length, 199);
  assert.equal(urls.attachmentUrl(key), '');
  assert.equal(urls.attachmentState(keys[200]), 'failed');
  assert.equal(urls.attachmentUrl(keys[400]), '');
  api.respond = null;
  await urls.refreshAttachments();
  assert.deepEqual(calls.slice(3).flat(), [keys[0], ...keys.slice(200)]);
  assert.equal(urls.trustedImageUrls.value.length, 401);
});

check('open inline images renew before expiry and re-expansion retries a failed renewal', async ({ open, clock, timers, calls, messages }) => {
  messages.value = [{ emailId: 1, content: html }, { emailId: 2, attList: [file] }];
  const urls = open();
  await flush();
  assert.deepEqual(calls, [[key, 'attachments/folder/inline.png']]);
  assert.match(urls.formatImage(html), /sig=test-1/);
  const [timer] = timers.keys();
  assert.equal(timer.delay, 3_570_000);
  clock.now += timer.delay;
  timer.fire();
  await flush();
  assert.match(urls.formatImage(html), /sig=test-2/);
  clock.now += 3_601_000;
  assert.equal(urls.attachmentUrl(file), '');
  assert.doesNotMatch(urls.formatImage(html), /attachments\//);
  assert.equal(calls.length, 2, 'rendering must not enqueue signing');
  api.respond = () => { throw new Error('offline'); };
  await urls.refreshAttachments();
  assert.equal(urls.failedImages(html), true);
  assert.equal(timers.size, 0);
  api.respond = null;
  await urls.refreshAttachments();
  assert.equal(urls.failedImages(html), false);
  assert.match(urls.formatImage(html), /sig=test-4/);
});

check('a hidden tab wakes after hours, overlapping visibility, focus and pageshow use one request', async ({ open, clock, timers, calls }) => {
  const urls = open();
  await flush();
  document.visibilityState = 'hidden';
  clock.now += 8 * 3_600_000;
  timers.keys().next().value.fire();
  await flush();
  assert.equal(calls.length, 1);
  document.visibilityState = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('focus'));
  window.dispatchEvent(new Event('pageshow'));
  await flush();
  assert.equal(calls.length, 2);
  assert.match(urls.attachmentUrl(key), /sig=test-2/);
  assert.equal(timers.size, 1);
});

check('public links retain release behavior and only listed attachments are trusted', async ({ open, settings, messages, calls, timers }) => {
  const old = Promise.withResolvers();
  api.respond = () => old.promise;
  messages.value[0].content = html;
  const urls = open();
  await flush();
  settings.r2Domain = 'https://cdn.example.test/';
  old.resolve(signed([key], 'old'));
  await flush();
  assert.equal(urls.attachmentUrl(file), `https://cdn.example.test/${key}`);
  assert.match(urls.formatImage(html), /https:\/\/cdn\.example\.test\/attachments\/file.png/);
  assert.deepEqual(urls.trustedImageUrls.value, [urls.attachmentUrl(key)]);
  assert.equal(calls.length, 1);
  assert.equal(timers.size, 0);
  api.respond = null;
  settings.r2Domain = '';
  await flush();
  assert.match(urls.attachmentUrl(key), /sig=test-2/);
});

check('reselecting the same id retries private attachments and retires the previous read', async ({ open, calls, messages }) => {
  let closed = 0;
  api.respond = () => ({ urls: {} });
  const urls = open(get => useReaderAttachments(() => get()[0], msg => [msg], () => closed++));
  await flush();
  assert.equal(urls.attachmentState(file), 'failed');
  api.respond = null;
  messages.value[0] = { ...messages.value[0] };
  await flush();
  assert.equal(urls.threadMessages.value[0], messages.value[0]);
  assert.match(urls.attachmentUrl(file), /sig=test-2/);
  const late = Promise.withResolvers();
  let signal;
  api.fetch = (_, options) => { signal = options.signal; return late.promise; };
  const read = urls.readAttachment(file, () => assert.fail('stale preview'));
  await flush();
  messages.value[0] = { ...messages.value[0] };
  assert.equal(signal.aborted, true);
  assert.equal(closed, 2);
  late.resolve(new Response('stale'));
  await read;
  await flush();
  assert.match(urls.attachmentUrl(file), /sig=test-3/);
  messages.value[0] = { emailId: 2, attList: [file] };
  await flush();
  assert.deepEqual(urls.threadMessages.value, []);
  assert.equal(urls.attachmentUrl(file), '');
  assert.equal(calls.length, 3);
});

check('out-of-order responses cannot survive a message, alias, session or scope change', async ({ open, messages, scope }) => {
  const pending = [];
  api.respond = () => { const d = Promise.withResolvers(); pending.push(d); return d.promise; };
  const urls = open(useMailboxAttachments);
  await flush();
  messages.value[0].emailId = 2;
  await flush();
  api.accounts.currentAccountId++;
  await flush();
  api.session = { sessionId: 'second' };
  api.update();
  await flush();
  pending.pop().resolve(signed([key], 'new'));
  await flush();
  assert.equal(pending.length, 3);
  for (const job of pending) job.resolve(signed([key], 'stale'));
  await flush();
  assert.match(urls.attachmentUrl(key), /sig=test-new/);
  api.session = null;
  window.dispatchEvent(new Event('storage'));
  assert.equal(urls.attachmentUrl(key), '');
  api.session = { sessionId: 'third' };
  api.update();
  await flush();
  scope.stop();
  pending.pop().resolve(signed([key], 'late'));
  await flush();
  assert.equal(urls.attachmentUrl(key), '');
  assert.deepEqual(urls.trustedImageUrls.value, []);
});

check('download re-signs on demand, retries a rejected GET once and releases the checked blob', async ({ open, calls, clock, scope, t }) => {
  const urls = open();
  await flush();
  clock.now += 3_601_000;
  const reads = [], revoked = [], clicks = [];
  let saved;
  api.fetch = url => {
    reads.push(url);
    return new Response('bytes', { status: reads.length === 1 ? 404 : 200 });
  };
  t.mock.method(URL, 'createObjectURL', blob => { saved = blob; return 'blob:test'; });
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
  document.createElement = () => ({ click() { clicks.push([this.href, this.download]); }, remove() {} });
  document.body = { append() {} };
  await Promise.all([urls.downloadAttachment(file), urls.downloadAttachment(file)]);
  assert.equal(calls.length, 3);
  assert.equal(reads.length, 2);
  assert.match(reads[0], /sig=test-2/);
  assert.match(reads[1], /sig=test-3/);
  assert.deepEqual(clicks, [['blob:test', file.filename]]);
  assert.equal(await saved.text(), 'bytes');
  scope.stop();
  assert.deepEqual(revoked, ['blob:test']);
});

check('only current local signed image errors offer retry and the shadow listener is detached', async ({ open, messages, calls }) => {
  const content = `<img src="/oss/${key}?v=2&amp;exp=1&amp;sig=old">`;
  messages.value = [{ emailId: 1, content }];
  const urls = open();
  const shadowRoot = new EventTarget();
  const element = { isConnected: true, querySelector: () => ({ shadowRoot }) };
  urls.vAttachmentImages.mounted(element);
  try {
    await flush();
    assert.deepEqual(calls, [[key]]);
    assert.doesNotMatch(urls.formatImage(content), /sig=old/);
    const old = urls.attachmentUrl(key);
    const [error] = getEventListeners(shadowRoot, 'error');
    const fail = src => error({ target: { tagName: 'IMG', src } });
    fail('https://remote.example.test' + old);
    assert.equal(urls.failedImages(content), false);
    fail(location.origin + old);
    assert.equal(urls.failedImages(content), true);
    assert.match(urls.formatImage(content), /data:image\/gif/);
    await urls.refreshAttachments();
    fail(location.origin + old);
    assert.equal(urls.failedImages(content), false);
    assert.match(urls.formatImage(content), /sig=test-2/);
  } finally {
    urls.vAttachmentImages.beforeUnmount(element);
  }
  assert.equal(getEventListeners(shadowRoot, 'error').length, 0);
});

check('a second tap after a slow download checks expiry and switching messages releases prepared bytes', async ({ open, messages, clock, t, calls }) => {
  const urls = open();
  const revoked = [];
  const prior = Object.getOwnPropertyDescriptor(navigator, 'userActivation');
  try {
    Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { isActive: false } });
    api.fetch = () => new Response('file');
    t.mock.method(URL, 'createObjectURL', () => 'blob:test-' + calls.length);
    t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
    await urls.downloadAttachment(file);
    assert.equal(urls.downloadUrl(file), 'blob:test-1');
    clock.now += 3_601_000;
    let prevented = false;
    await urls.downloadAttachment(file, { currentTarget: { href: urls.downloadUrl(file) }, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(urls.downloadUrl(file), 'blob:test-2');
    assert.deepEqual(revoked, ['blob:test-1']);
    messages.value[0].attList = [];
    assert.deepEqual(revoked, ['blob:test-1', 'blob:test-2']);
  } finally {
    if (prior) Object.defineProperty(navigator, 'userActivation', prior);
    else delete navigator.userActivation;
  }
});

check('preview and download failures are retryable, stale reads cannot publish', async ({ open, messages, calls }) => {
  const urls = open();
  const results = [];
  const read = () => urls.readAttachment(file, blob => results.push(blob));
  api.fetch = () => new Response(null, { status: 403 });
  await read();
  assert.equal(calls.length, 2);
  assert.equal(urls.attachmentState(file), 'failed');
  api.fetch = () => new Response('unexpected', { headers: { 'content-type': 'text/html' } });
  await read();
  assert.equal(urls.attachmentState(file), 'failed');
  const old = Promise.withResolvers();
  let signal;
  api.fetch = (_, options) => { signal = options.signal; return old.promise; };
  const reading = read();
  await flush();
  messages.value = [];
  assert.equal(signal.aborted, true);
  old.resolve(new Response('stale'));
  await reading;
  assert.deepEqual(results, []);
  messages.value = [{ emailId: 2, attList: [file] }];
  api.fetch = () => new Response('current');
  await read();
  assert.equal(await results[0].text(), 'current');
});
