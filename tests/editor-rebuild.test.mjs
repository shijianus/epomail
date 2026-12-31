import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import * as drafts from '../mail-vue/src/utils/compose-draft.js';

const require = createRequire(new URL('../mail-vue/package.json', import.meta.url));
const vue = require('vue');
const { parse, compileScript, babelParse } = require('vue/compiler-sfc');
const flush = () => new Promise(resolve => setImmediate(resolve));

// Run both real setup scripts, the writer's actual editor binding and Vue watchers.
// Only the unrelated controls are omitted from the in-memory renderer.
function compile(path) {
  const file = new URL(`../mail-vue/src/${path}/index.vue`, import.meta.url);
  let source = readFileSync(file, 'utf8');
  if (path === 'layout/write') {
    const tag = source.match(/<tinyEditor\b[^>]+\/>/)[0];
    const setup = source.slice(source.indexOf('<script setup>')).replace('defineExpose({', 'defineExpose({ clearContent, chooseFile,');
    source = `<template>${tag}</template>\n${setup}`;
  }
  const { descriptor, errors } = parse(source, { filename: file.pathname });
  assert.deepEqual(errors, []);
  let { content } = compileScript(descriptor, { id: 'editor-test', inlineTemplate: true, genDefaultAs: 'component' });
  const bindings = {};
  for (const node of babelParse(content, { sourceType: 'module' }).program.body.reverse()) {
    if (node.type !== 'ImportDeclaration') continue;
    if (node.source.value === 'vue') {
      for (const spec of node.specifiers) bindings[spec.local.name] = vue[spec.imported.name];
    }
    content = content.slice(0, node.start) + content.slice(node.end);
  }
  return stubs => {
    const scope = { ...bindings, ...stubs };
    return new Function(...Object.keys(scope), `${content}\nreturn component;`)(...Object.values(scope));
  };
}
const editorComponent = compile('components/tiny-editor');
const writerComponent = compile('layout/write');
const renderer = vue.createRenderer({
  createElement: tag => ({ tag }), createComment: () => ({}), createText: text => ({ text }),
  insert(node, parent) { node.parent = parent; (parent.children ??= new Set()).add(node); },
  remove(node) { node.parent?.children.delete(node); node.parent = null; },
  parentNode: node => node.parent, nextSibling: () => null,
  patchProp(node, key, _, value) { node[key] = value; },
  setElementText(node, text) { node.text = text; }, setText(node, text) { node.text = text; }
});

function find(node, tag) {
  if (node?.tag === tag) return node;
  for (const child of node?.children || []) {
    const match = find(child, tag);
    if (match) return match;
  }
}

const image = 'data:image/png;base64,AQID';
function mockEditor(options) {
  const events = new Map();
  const ed = {
    options, html: '', caret: 0, focused: false, initialized: false, resets: 0,
    on(names, fn) { for (const name of names.split(' ')) events.set(name, fn); },
    fire(name) { events.get(name)?.(); },
    finish() { this.initialized = true; this.fire('init'); options.init_instance_callback?.(this); },
    destroy() { this.destroyed = true; this.fire('change'); },
    focus() { this.focused = true; this.fire('focus'); }, hasFocus() { return this.focused; },
    resetContent(value) { this.resets++; this.html = value; this.caret = 0; this.fire('change'); },
    getContent({ format } = {}) {
      assert.ok(this.initialized && !this.destroyed, 'read from an unready or destroyed editor');
      if (format === 'text') return this.html.replace(/<[^>]+>/g, '');
      // Like TinyMCE 7, HTML serialization resolves images owned by its blob cache.
      return format === 'raw' ? this.html : this.html.replace('blob:local', image);
    },
    editorUpload: { blobCache: { create: () => ({ blobUri: () => 'blob:local' }), add() {} } },
    selection: {
      getBookmark(type, normalized) { assert.deepEqual([type, normalized], [2, true]); return { offset: ed.caret }; },
      moveToBookmark(mark) { ed.caret = mark.offset; }
    }
  };
  options.setup(ed);
  return ed;
}

async function withWriter(run, delayed = false) {
  const rows = new Map(), attachments = new Map(), editors = [], readers = [];
  const inputs = [], reads = [], notices = [];
  const table = data => ({
    get: id => data.get(id), delete: id => data.delete(id),
    put(row) { const id = row.draftId ?? data.size + 1; data.set(id, { ...row, draftId: id }); return id; }
  });
  const db = vue.shallowRef({ draft: table(rows), att: table(attachments), transaction: (...args) => args.at(-1)() });
  const ui = vue.reactive({ dark: false }), settings = vue.reactive({ lang: 'en' });
  const window = new EventTarget();
  const tinymce = { init(options) { editors.push(mockEditor(options)); } };
  if (!delayed) window.tinymce = tinymce;
  let script;
  const document = {
    querySelector: () => script, head: { appendChild(node) { script = node; } },
    createElement: tag => tag === 'script' ? Object.assign(new EventTarget(), {
      remove() { if (script === this) script = undefined; }
    }) : {
      setAttribute() {}, addEventListener(_, fn) { this.pick = fn; },
      click() {
        if (this.multiple) inputs.push(this);
        else this.pick({ target: { files: [{ name: 'test.png' }] } });
      }
    }
  };
  const deps = {
    window, document, useSettingStore: () => settings, useUiStore: () => ui,
    useI18n: () => ({ locale: vue.toRef(settings, 'lang'), t: key => key }), loading: () => null,
    FileReader: class { readAsDataURL() { this.result = image; readers.push(this); } },
    fileToBase64(file) {
      const read = Promise.withResolvers();
      reads.push({ name: file.name, ...read });
      return read.promise;
    },
    ElMessage: { error: key => notices.push(key), warning: key => notices.push(key) }
  };
  let confirmClear;
  const app = renderer.createApp(writerComponent({
    ...deps, ...drafts, db, tinyEditor: editorComponent(deps),
    ElMessageBox: { confirm: () => new Promise(resolve => { confirmClear = resolve; }) },
    useWriterStore: () => ({ bindIdentity() {} }), useAccountStore: () => ({}), useUserStore: () => ({}),
    userDraftStore: () => ({ refreshList: 0 }), useEmailStore: () => ({}),
    tabSession: { subscribe: () => () => {} }, resolveTabSession: () => 1, isSameTabIdentity: Object.is
  }));
  try {
    const writer = app.mount({});
    await run({
      writer, rows, attachments, editors, readers, reads, notices, ui, settings, tinymce, current: () => editors.at(-1),
      choose() {
        writer.chooseFile();
        const input = inputs.pop();
        return (...names) => input.onchange({ target: { files: names.map(name => ({ name, type: 'text/plain', size: 3 })) } });
      },
      retry: () => find(writer.$refs.editor?.$el, 'button'),
      confirm: async () => { confirmClear(); await flush(); },
      close: async () => {
        const event = new Event('keydown');
        event.key = 'Escape';
        window.dispatchEvent(event);
        await flush();
      },
      script: () => script,
      load: async () => { window.tinymce = tinymce; script.dispatchEvent(new Event('load')); await flush(); }
    });
  } finally {
    app.unmount();
    for (const read of reads) read.resolve('');
    script?.dispatchEvent(new Event('error'));
    script?.remove();
    await flush();
    rows.clear(); attachments.clear(); editors.length = readers.length = inputs.length = reads.length = 0;
  }
}

test('new mail preserves inline images, an unreported edit and the caret through rapid rebuilds', () =>
  withWriter(async ({ writer, rows, ui, settings, current }) => {
    writer.open(); await flush();
    const initial = current(); initial.finish();
    initial.html = '<div>first</div>'; initial.fire('input'); await flush();
    assert.equal(initial.resets, 1, 'echoing an edit must not reset the selection');
    initial.caret = 3;
    initial.html = '<div>latest<img src="blob:local"></div>';
    ui.dark = true; await flush();
    const pending = current();
    const expected = `<div>latest<img src="${image}"></div>`;
    assert.equal(writer.$refs.editor.getContent(), expected);
    assert.equal(rows.get(1).content, expected);
    assert.equal(rows.get(1).text, 'latest');
    settings.lang = 'zh'; await flush();
    const live = current(); live.fire('change'); live.finish();
    assert.equal(live.options.skin, 'oxide-dark');
    assert.equal(live.options.language, 'zh_CN');
    assert.equal(live.html, expected);
    assert.equal(live.caret, 3);
    live.html = '<div>newest</div>'; live.fire('input');
    pending.finish(); pending.fire('change'); initial.fire('input'); await flush();
    assert.equal(rows.get(1).content, live.html);
    assert.equal(rows.get(1).revision, 3);
  }));

test('existing draft hydration is silent and a cleared body stays empty across locale changes', () =>
  withWriter(async ({ writer, rows, settings, current }) => {
    rows.set(7, { draftId: 7, revision: 5, subject: 'keep', content: '<div>old</div>', text: 'old' });
    writer.openDraft(rows.get(7)); await flush();
    current().finish(); current().fire('change'); await flush();
    assert.equal(rows.get(7).revision, 5);
    current().html = '<div>edited</div>'; current().fire('input'); await flush();
    settings.lang = 'zh-Hant'; await flush(); current().finish();
    assert.equal(current().html, '<div>edited</div>');
    current().html = ''; current().fire('input'); current().focused = false;
    settings.lang = 'en'; await flush(); current().finish(); await flush();
    assert.equal(current().html, '');
    assert.equal(current().focused, false);
    assert.equal(rows.get(7).content, '');
    assert.equal(rows.get(7).text, '');
    assert.equal(rows.get(7).revision, 7);
  }));

test('a closed draft cannot inject old initialization, input or image callbacks into another draft', () =>
  withWriter(async ({ writer, rows, readers, current, ui, close }) => {
    writer.open(); await flush();
    const old = current(); old.finish(); old.html = '<div>A</div>'; old.fire('input');
    old.options.file_picker_callback(() => assert.fail('stale image callback'));
    ui.dark = true; await flush();
    const pending = current(); await close();
    rows.set(2, { draftId: 2, content: '<div>B</div>', revision: 1 });
    writer.openDraft(rows.get(2)); await flush(); current().finish();
    pending.finish(); pending.fire('input'); old.fire('change'); readers[0].onload(); await flush();
    assert.equal(current().html, '<div>B</div>');
    assert.equal(rows.get(2).revision, 1);
    assert.equal(rows.get(1).content, '<div>A</div>');
    await close(); writer.open(); await flush(); current().finish();
    assert.equal(current().html, '');
  }));

test('explicit clear during initialization discards the previous snapshot and bookmark', () =>
  withWriter(async ({ writer, rows, current, ui, confirm }) => {
    rows.set(3, { draftId: 3, content: '<div>old</div>', revision: 1 });
    writer.openDraft(rows.get(3)); await flush(); current().finish();
    current().caret = 2;
    ui.dark = true; await flush();
    writer.clearContent(); await confirm();
    assert.equal(writer.$refs.editor.getContent(), '');
    current().finish(); current().fire('change'); await flush();
    assert.equal(current().html, '');
    assert.equal(current().caret, 0);
    assert.equal(rows.size, 0);
  }));

test('close flushes the last edit and a late clear confirmation cannot affect the next draft', () =>
  withWriter(async ({ writer, rows, current, close, confirm }) => {
    writer.open(); await flush(); current().finish();
    current().html = '<div>last edit</div>';
    writer.clearContent(); await close();
    assert.equal(rows.get(1)?.content, '<div>last edit</div>');
    rows.set(2, { draftId: 2, content: '<div>other</div>', revision: 1 });
    writer.openDraft(rows.get(2)); await flush(); current().finish(); await confirm();
    assert.equal(current().html, '<div>other</div>');
    assert.equal(rows.get(2).revision, 1);
  }));

test('clear retires a partially read file list without recreating a deleted draft or blocking close', () =>
  withWriter(async ({ writer, rows, attachments, current, choose, confirm, reads, close, notices }) => {
    writer.open(); await flush(); current().finish();
    const picked = choose()('first.txt', 'late.txt', 'never.txt');
    reads[0].resolve('YWJj'); await flush();
    assert.equal(attachments.get(1).attachments[0].filename, 'first.txt');
    writer.clearContent(); await confirm();
    assert.equal(attachments.size, 0);
    reads[1].resolve('ZGVm'); await flush();
    assert.equal(rows.size, 0, 'late read recreated a cleared draft');
    assert.equal(attachments.size, 0);
    assert.deepEqual(reads.map(read => read.name), ['first.txt', 'late.txt']);
    await picked;
    const pending = choose()('pending.txt');
    writer.clearContent(); await confirm(); await close();
    assert.deepEqual(notices, []);
    assert.equal(writer.$refs.editor, null);
    reads.at(-1).resolve('YWJj'); await pending; await flush();
    assert.equal(rows.size, 0);
  }));

test('clear ignores stale pickers and errors without releasing a newer attachment read', () =>
  withWriter(async ({ writer, rows, attachments, current, choose, confirm, reads, close, notices }) => {
    writer.open(); await flush(); current().finish();
    const oldPicker = choose();
    const old = choose()('old.txt');
    writer.clearContent(); await confirm();
    const latePick = oldPicker('late.txt');
    const fresh = choose()('new.txt');
    reads[0].reject(new Error('cancelled')); await old; await flush();
    assert.deepEqual(notices, [], 'stale read must not show an error');
    assert.deepEqual(reads.map(read => read.name), ['old.txt', 'new.txt']);
    await latePick; await close();
    assert.deepEqual(notices, ['composeDraftSaving']);
    reads[1].resolve('YWJj'); await fresh; await close();
    assert.equal(writer.$refs.editor, null);
    assert.equal(rows.size, 1);
    assert.deepEqual(attachments.get(1).attachments.map(item => item.filename), ['new.txt']);
  }));

test('explicit clear also retires an inline image reader on the same live editor', () =>
  withWriter(async ({ writer, rows, readers, current, confirm }) => {
    writer.open(); await flush(); current().finish();
    const picked = [];
    current().options.file_picker_callback(url => picked.push(url));
    writer.clearContent(); await confirm();
    readers[0].onload(); await flush();
    assert.deepEqual(picked, []);
    assert.equal(rows.size, 0);
    current().options.file_picker_callback(url => picked.push(url));
    readers[1].onload();
    assert.deepEqual(picked, ['blob:local']);
  }));

test('a failed script is removed and the visible retry restores the same draft and attachments', () =>
  withWriter(async ({ writer, rows, attachments, editors, current, script, load, retry, ui }) => {
    const content = `<div>saved<img src="${image}"></div>`;
    const files = [{ filename: 'saved.txt', content: 'YWJj' }];
    rows.set(7, { draftId: 7, content, revision: 5 });
    attachments.set(7, { draftId: 7, attachments: files });
    writer.openDraft({ ...rows.get(7), attachments: files }); await flush();
    const failed = script();
    failed.dispatchEvent(new Event('error')); await flush();
    assert.equal(script(), undefined, 'failed script still in document');
    assert.equal(getEventListeners(failed, 'load').length, 0);
    assert.equal(writer.$refs.editor.getContent(), content);
    assert.equal(retry()?.text, 'mailListLoadRetry');
    retry().onClick(); await flush();
    assert.notEqual(script(), failed);
    ui.dark = true;
    failed.dispatchEvent(new Event('load')); await flush();
    assert.equal(editors.length, 0);
    await load();
    assert.equal(editors.length, 1);
    assert.equal(current().options.target.tag, 'textarea');
    assert.equal(current().options.skin, 'oxide-dark');
    current().finish(); await flush();
    assert.equal(retry(), undefined);
    assert.equal(current().html, content);
    assert.equal(rows.get(7).revision, 5);
    assert.deepEqual(attachments.get(7).attachments, files);
    assert.equal(getEventListeners(script(), 'error').length, 0);
  }, true));

test('a script failure after closing cannot strand a new draft on a dead node', () =>
  withWriter(async ({ writer, rows, current, script, load, close }) => {
    rows.set(1, { draftId: 1, content: '<div>first</div>', revision: 1 });
    writer.openDraft(rows.get(1)); await flush();
    const pending = script();
    await close();
    pending.dispatchEvent(new Event('error')); await flush();
    rows.set(2, { draftId: 2, content: '<div>second</div>', revision: 1 });
    writer.openDraft(rows.get(2)); await flush();
    assert.notEqual(script(), pending);
    await load(); current().finish();
    assert.equal(current().html, '<div>second</div>');
    assert.equal(rows.get(1).content, '<div>first</div>');
  }, true));

test('an initialization rejection preserves the latest edit and ignores late callbacks on retry', () =>
  withWriter(async ({ writer, rows, current, ui, tinymce, retry }) => {
    writer.open(); await flush(); current().finish();
    current().html = '<div>latest</div>';
    const init = tinymce.init;
    const failure = Promise.withResolvers();
    failure.promise.catch(() => {});
    tinymce.init = options => { init(options); return failure.promise; };
    ui.dark = true; await flush();
    const stale = current();
    failure.reject(new Error('init failed')); await flush();
    assert.equal(retry()?.text, 'mailListLoadRetry');
    assert.equal(writer.$refs.editor.getContent(), '<div>latest</div>');
    tinymce.init = init;
    retry().onClick(); await flush();
    assert.equal(current().options.target.tag, 'textarea');
    current().finish(); stale.finish(); stale.fire('input'); await flush();
    assert.equal(current().html, '<div>latest</div>');
    assert.equal(rows.get(1).content, current().html);
  }));

test('a delayed script initializes only the current draft using the latest settings', () =>
  withWriter(async ({ writer, rows, editors, current, close, load, ui }) => {
    writer.open(); await flush(); ui.dark = true; await flush(); await close();
    rows.set(1, { draftId: 1, content: '<div>second</div>', revision: 1 });
    writer.openDraft(rows.get(1)); await flush(); await load();
    assert.equal(editors.length, 1);
    assert.equal(current().options.skin, 'oxide-dark');
    assert.equal(current().options.target.tag, 'textarea');
    current().finish();
    assert.equal(current().html, '<div>second</div>');
  }, true));
