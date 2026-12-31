import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { getEventListeners } from 'node:events'
import { readFileSync } from 'node:fs'
import * as selectionUtils from '../mail-vue/src/utils/mail-selection.js'
import * as threads from '../mail-vue/src/utils/thread-utils.js'
import * as actions from '../mail-vue/src/utils/mail-actions.js'
import { EmailUnreadEnum } from '../mail-vue/src/enums/email-enum.js'
import { isSameTabIdentity } from '../mail-vue/src/utils/tab-session.js'
import i18n from '../mail-vue/src/i18n/index.js'
import { pollMailbox } from '../mail-vue/src/utils/mail-poll-batch.js'

const require = createRequire(new URL('../mail-vue/package.json', import.meta.url))
const { parse, babelParse } = require('vue/compiler-sfc')
const { createPinia, defineStore, disposePinia, getActivePinia, setActivePinia } = require('pinia')
const { ref, computed, watch, reactive, effectScope, nextTick, proxyRefs } = require('vue')
const { useMailSelection } = selectionUtils

for (const draft of [true, false]) {
  test(`${draft ? 'draft' : 'message'}: single select, select all, deselect and filter use the same IDs`, () => {
    const source = [101, 102].map(id => draft ? { draftId: id, emailId: 0 } : { emailId: id })
    const rows = ref([...source.map(item => ({ ...item })), { expand: 'loading' }])
    const selection = useMailSelection(rows, draft)
    selection.toggleRow(rows.value[0], true)
    assert.deepEqual(selection.selectedIds.value, [101])
    assert.equal(selection.isIndeterminate.value, true)
    selection.toggleAll(true)
    assert.equal(selection.checkAll.value, true)
    selection.toggleRow(rows.value[1], false)
    assert.deepEqual(selection.selectedIds.value, [101])
    assert.equal(selection.checkAll.value, false)
    assert.equal(selection.isIndeterminate.value, true)
    rows.value = [{ ...source[1] }]
    assert.deepEqual(selection.selectedIds.value, [])
    selection.toggleAll(true)
    assert.deepEqual(selection.selectedIds.value, [102])
    selection.deselect([102])
    assert.deepEqual(selection.selectedIds.value, [])
  })
}

test('a conversation becomes indeterminate when new mail arrives and deselect clears the whole group', () => {
  const rows = ref([{ emailId: 2, threadEmails: [{ emailId: 1 }, { emailId: 2 }] }, { expand: 'separator' }])
  const selection = useMailSelection(rows, false)
  selection.toggleRow(rows.value[0], true)
  assert.deepEqual(selection.selectedIds.value, [1, 2])
  rows.value[0].threadEmails.push({ emailId: 3 })
  assert.equal(selection.rowMixed(rows.value[0]), true)
  assert.equal(selection.rowChecked(rows.value[0]), false)
  assert.deepEqual(selection.selectedIds.value, [1, 2])
  selection.toggleRow(rows.value[0], false)
  assert.deepEqual(selection.selectedIds.value, [])
})

function mailbox(count) {
  const received = []
  const view = {
    canSelect: true, latestEmail: { emailId: 100, reqAccountId: 1, allReceive: 0 },
    addItem(row) { received.push(row.emailId); this.latestEmail = row }
  }
  const fetchBatch = async cursor => Array.from({ length: Math.min(20, 100 + count - cursor) },
    (_, i) => ({ emailId: cursor + i + 1 })).reverse()
  return { view, fetchBatch, current: () => true, received }
}

for (const n of [0, 19, 20, 21, 25, 41, 121]) {
  test(`incremental batches deliver ${n} messages once in cursor order`, async () => {
    const m = mailbox(n)
    await pollMailbox(m)
    assert.equal(m.received.length, Math.min(n, 100))
    await pollMailbox(m)
    assert.deepEqual(m.received, Array.from({ length: n }, (_, i) => i + 101))
    assert.equal(m.view.latestEmail.reqAccountId, 1)
  })
}

test('ascending pagination already rendered a full batch before the next poll', async () => {
  const m = mailbox(22)
  const visible = new Set(Array.from({ length: 21 }, (_, i) => 101 + i))
  m.view.addItem = row => {
    if (visible.has(row.emailId)) return false
    visible.add(row.emailId)
    m.received.push(row.emailId)
    return true
  }
  await pollMailbox(m)
  assert.deepEqual(m.received, [122])
  assert.equal(m.view.latestEmail.emailId, 122)
  assert.equal(m.view.latestEmail.reqAccountId, 1)
  await pollMailbox(m)
  assert.deepEqual(m.received, [122])
})

test('a failed second page resumes at the last applied ID', async () => {
  const m = mailbox(41)
  await assert.rejects(pollMailbox({ ...m, fetchBatch: cursor => {
    if (cursor === 120) throw new Error('offline')
    return m.fetchBatch(cursor)
  } }), /offline/)
  await pollMailbox(m)
  assert.deepEqual(m.received, Array.from({ length: 41 }, (_, i) => i + 101))
})

test('discard late responses and refresh filtered views instead of appending unfiltered rows', async () => {
  const m = mailbox(4)
  let active = true
  await pollMailbox({ ...m, current: () => active, fetchBatch: cursor => {
    active = false
    return m.fetchBatch(cursor)
  } })
  let refreshes = 0
  m.view.refreshList = () => refreshes++
  await pollMailbox({ ...m, filtered: true })
  assert.equal(refreshes, 1)
  assert.deepEqual(m.received, [])
})

// Run the real setup scripts, Pinia store and HTTP adapters. Strip module
// boundaries only: no copying the handlers or emulating their decisions.
function fixtureModule(path, names) {
  let code = readFileSync(new URL(`../mail-vue/src/${path}`, import.meta.url), 'utf8')
  if (path.endsWith('.vue')) {
    const { descriptor, errors } = parse(code, { filename: path })
    assert.deepEqual(errors, [])
    code = descriptor.scriptSetup.content
  }
  for (const node of babelParse(code, { sourceType: 'module' }).program.body.reverse()) {
    if (node.type === 'ImportDeclaration') code = code.slice(0, node.start) + code.slice(node.end)
    if (node.type === 'ExportNamedDeclaration') code = code.slice(0, node.start) + code.slice(node.declaration.start)
  }
  code = code.replaceAll('import.meta.env.DEV', 'false')
  return bindings => new Function(...Object.keys(bindings), `'use strict';{\n${code}\nreturn {${names}}\n}`)(...Object.values(bindings))
}

const request = fixtureModule('request/email.js', 'emailDelete, emailRestore, emailReportSpam, emailSidebarStats')
const adminRequest = fixtureModule('request/all-email.js', 'allEmailDelete, allEmailBatchDelete, allEmailBatchPreview, allEmailLatest, allEmailList')
const loadStore = fixtureModule('store/email.js', 'useEmailStore')
const loadList = fixtureModule('components/email-scroll/index.vue', `list, emailList, total, selectedIds, toggleRow, toggleAll,
  handleDelete, handleBatchRestore, rightDelete, handleRestore, refreshList, getEmailList, latestEmail, addItem, canSelect`)
const loadReader = fixtureModule('views/content/index.vue', `handleMsgMoreCommand, handleDelete, handleRestore, threadMessages,
  handleReportSpam, submitReportSpam, reportDialogVisible, reportForm`)
const loadAdmin = fixtureModule('views/all-email/index.vue', 'sysEmailScroll, clearParams, openBathDelete, batchDelete, getEmailList')
const flush = () => new Promise(resolve => setImmediate(resolve))
const mail = (emailId, extra) => ({ emailId, userId: 3, accountId: 8, toEmail: 'alias@example.test',
  type: 0, subject: emailId === 11 ? 'Notes' : 'Re: Notes', isDel: 0, ...extra })
const ids = rows => rows.map(item => item.emailId)
const receipt = (...affectedIds) => ({ affectedIds, affectedCount: affectedIds.length })
const text = node => Array.isArray(node) ? node.map(text).join('') : typeof node === 'string' ? node : node?.children ? text(node.children) : ''

async function withMail(type, messages, run) {
  const scope = effectScope()
  const previous = getActivePinia()
  const pinia = createPinia()
  const calls = [], dialogs = [], notices = [], reads = []
  const session = { u: 0, userId: 3, sessionId: 'local-fixture' }
  const accounts = reactive({ currentAccountId: 8, currentAccount: { allReceive: 0 } })
  const router = { currentRoute: ref({ name: type === 'all-email' ? 'manage-mail' : type }) }
  const h = { calls, dialogs, notices, reads, accounts, router, session,
    rows: messages.map(item => ({ ...item })), preview: [],
    page: () => ({ list: h.rows.map(item => ({ ...item })), total: h.rows.length, latestEmail: { emailId: h.rows[0]?.emailId || 0 } }) }
  function write(method, url, data) {
    calls.push({ method, url, data })
    return typeof h.response === 'function' ? h.response() : h.response
  }
  const http = {
    delete: (url, opts) => write('DELETE', url, opts.params || opts.data),
    put: (url, data) => write('PUT', url, data),
    get(url, opts) {
      reads.push([url, opts?.params])
      if (url === '/allEmail/batchDelete') return h.preview
      if (url === '/allEmail/latest') return []
      if (url === '/allEmail/list') return h.page()
      return h.stats?.() || {}
    }
  }
  const bindings = {
    ...selectionUtils, ...threads, ...actions, ...request({ http }), ...adminRequest({ http }),
    ref, computed, watch, reactive, nextTick, defineStore, router, i18n, isSameTabIdentity, EmailUnreadEnum, pollMailbox,
    useRouter: () => router, useRoute: () => router.currentRoute.value, useI18n: () => i18n.global,
    useAccountStore: () => accounts, useUserStore: () => ({ user: { userId: 3, email: 'owner@example.test' } }),
    useUiStore: () => ({ conversationView: true }), useSettingStore: () => ({ settings: {} }),
    hasPerm: () => true, resolveTabSession: () => ({ ...session }),
    ElMessageBox: { async confirm(summary, title, opts) {
      const targets = summary.children[2].children
      dialogs.push({ title, label: opts.confirmButtonText, count: text(summary.children[0]),
        warning: text(summary.children[1]), ids: targets.map(row => row.props['data-mail-target']), owners: targets.map(text) })
      return h.confirm?.()
    } },
    ElMessage: message => notices.push(message),
    defineOptions() {}, defineEmits: () => () => {}, defineExpose() {}, onMounted() {}, onUnmounted() {},
    onActivated: fn => { h.activate = fn }, onDeactivated: fn => { h.deactivate = fn },
    setTimeout() {}, requestAnimationFrame: fn => fn(), sleep() {}, fromNow() {},
    innerWidth: 1440, DOMRect: { fromRect: rect => rect }, document: { querySelector: () => null },
    localStorage: { getItem: () => null, setItem() {} }, useScroll: () => ({ arrivedState: reactive({ bottom: false }) }),
    useReaderAttachments: (current, getThread) => ({ threadMessages: computed(() => current() ? getThread(current()) : []) }),
    useMailboxAttachments: () => ({}), useEmailPolling: options => { h.poll = options.tick }, getContentProcessingPolicy: () => ({}),
    defineProps: () => ({ type, get timeSort() { return h.sort || 0 }, getEmailList: (id, size) => { reads.push(['page', id]); return h.page(id, size) } })
  }
  try {
    const { useEmailStore } = loadStore(bindings)
    h.store = useEmailStore(pinia)
    bindings.useEmailStore = () => h.store
    h.view = scope.run(() => proxyRefs(loadList(bindings)))
    h.activate()
    await flush()
    h.reader = () => {
      h.store.contentData.email = h.view.list[0]
      return scope.run(() => proxyRefs(loadReader(bindings)))
    }
    h.admin = () => scope.run(() => proxyRefs(loadAdmin(bindings)))
    await run(h)
  } finally {
    scope.stop()
    disposePinia(pinia)
    setActivePinia(previous)
    h.rows.length = calls.length = dialogs.length = notices.length = reads.length = 0
  }
}

for (const threadId of [undefined, 'same-id']) {
  test(`${threadId ? 'explicit' : 'fallback'} thread: separate owners, aliases, trash and individual admin targets`, async () => {
    const items = [mail(11, { threadId }), mail(22, { threadId, userId: 4, accountId: 9, toEmail: 'other@example.test' }),
      mail(33, { threadId, accountId: 10 }), mail(44, { threadId, isDel: 1 }), mail(55, { threadId })]
    const grouped = threads.aggregateThreads(items, 'email', true)
    assert.deepEqual(grouped.map(row => ids(row.threadEmails)), [[11, 55], [22], [33], [44]])
    assert.deepEqual(ids(threads.readerThread({ ...items[0], threadEmails: items }, [], true)), [11, 55])
    assert.deepEqual(ids(threads.readerThread(items[0], items, true)), [11, 55])
    await withMail('all-email', items, async h => {
      const { view } = h
      assert.deepEqual(ids(view.list.filter(row => !row.expand)), [11, 22, 33, 44, 55])
      view.toggleRow(view.list[1], true)
      assert.deepEqual(view.selectedIds, [22])
      h.response = receipt(22)
      await view.handleDelete()
      assert.deepEqual(h.dialogs[0].ids, [22])
      assert.match(h.dialogs[0].owners[0], /#4.*#9.*other@example.test/)
      assert.deepEqual(h.calls, [{ method: 'DELETE', url: '/allEmail/delete', data: { targets: [{ emailId: 22, userId: 4, accountId: 9 }] } }])
      assert.deepEqual(ids(view.emailList), [11, 33, 44, 55])
      assert.equal(view.total, 4)
    })
  })
}

test('hash navigation cancels even a silent dialog and releases the next admin action', async () => {
  const events = new EventTarget()
  const properties = ['addEventListener', 'removeEventListener']
  const original = Object.getOwnPropertyDescriptors(globalThis)
  try {
    for (const name of properties) globalThis[name] = events[name].bind(events)
    await withMail('all-email', [mail(11)], async h => {
      const silent = Promise.withResolvers()
      h.confirm = () => silent.promise
      h.view.toggleAll(true)
      const pending = h.view.handleDelete()
      assert.equal(getEventListeners(events, 'hashchange').length, 1)
      events.dispatchEvent(new Event('hashchange'))
      await pending
      assert.equal(getEventListeners(events, 'hashchange').length, 0)
      assert.deepEqual(h.calls, [])
      h.confirm = null
      h.response = receipt(11)
      await h.view.handleDelete()
      silent.resolve()
      await flush()
      assert.equal(h.dialogs.length, 2)
      assert.equal(h.calls.length, 1)
      assert.deepEqual(h.calls[0].data.targets, [{ emailId: 11, userId: 3, accountId: 8 }])
      assert.equal(getEventListeners(events, 'hashchange').length, 0)
    })
  } finally {
    for (const name of properties) {
      if (original[name]) Object.defineProperty(globalThis, name, original[name])
      else delete globalThis[name]
    }
  }
})

test('selection cannot follow a recycled ID into another mailbox', () => {
  const rows = ref([mail(11)])
  const selection = useMailSelection(rows, false)
  selection.toggleAll(true)
  rows.value = [mail(11, { accountId: 99 })]
  assert.equal(selection.rowChecked(rows.value[0]), false)
  assert.deepEqual(selection.selectedMessages.value, [])
  rows.value.push(mail(11))
  selection.toggleAll(true)
  assert.deepEqual(selection.selectedIds.value, [])
})

for (const trash of [false, true]) {
  test(`${trash ? 'trash' : 'inbox'} reader: cancel thread, then act on old and latest, leaving the middle message`, async () => {
    await withMail(trash ? 'trash' : 'email', [22, 17, 11].map(id => mail(id, { isDel: Number(trash) })), async h => {
      const reader = h.reader()
      const command = id => reader.handleMsgMoreCommand('delete', reader.threadMessages.find(msg => msg.emailId === id))
      h.confirm = () => Promise.reject('cancel')
      await reader.handleDelete()
      assert.deepEqual(h.dialogs[0].ids, [11, 17, 22])
      assert.match(h.dialogs[0].count, /3/)
      assert.match(h.dialogs[0].title, /会话/)
      assert.deepEqual(h.calls, [])
      assert.equal(h.view.total, 3)
      h.confirm = null
      for (const id of [11, 22]) {
        h.response = receipt(id)
        await command(id)
        const dialog = h.dialogs.at(-1)
        assert.deepEqual(dialog.ids, [id])
        assert.match(dialog.title, /仅此邮件/)
        assert.match(dialog.count, /1/)
        assert.match(dialog.owners[0], /#3.*owner@example.test.*#8.*alias@example.test/)
        assert.equal(dialog.label, trash ? '永久删除' : '移入回收站')
        assert.equal(dialog.warning.includes('无法撤销'), trash)
        assert.deepEqual(h.calls.at(-1), { method: 'DELETE', url: '/email/delete', data: { emailIds: String(id), physical: trash, fromTrash: trash ? 1 : undefined } })
        assert.deepEqual(h.store.mailChange.ids, [id])
        assert.deepEqual(ids(h.view.emailList), id === 11 ? [22, 17] : [17])
        if (id === 11) assert.deepEqual(ids(reader.threadMessages), [17, 22])
      }
      assert.equal(h.store.contentData.email, null)
      assert.equal(h.view.total, 1)
    })
  })
}

test('reader discards a pending old-message action when the route or conversation changes', async () => {
  for (const change of [h => { h.router.currentRoute.value = { name: 'trash' } }, h => { h.store.contentData.email = mail(99) },
    h => { h.accounts.currentAccountId++ }, h => { h.session.sessionId = 'changed' }, h => h.view.refreshList()]) {
    await withMail('email', [mail(22), mail(11)], async h => {
      const reader = h.reader()
      h.confirm = () => change(h)
      await reader.handleMsgMoreCommand('delete', reader.threadMessages[0])
      assert.deepEqual(h.dialogs[0].ids, [11])
      assert.deepEqual(h.calls, [])
      assert.deepEqual(ids(h.view.emailList), [22, 11])
      assert.equal(h.store.mailChange, null)
    })
  }
})

test('reporting an older message sends and removes only its ID; the toolbar still targets the representative', async () => {
  await withMail('email', [mail(22), mail(17), mail(11)], async h => {
    const reader = h.reader()
    reader.handleMsgMoreCommand('spam', reader.threadMessages[0])
    assert.equal(reader.reportDialogVisible, true)
    reader.reportForm.category = 'other'
    reader.reportForm.reason = 'older message'
    h.response = receipt(11)
    await reader.submitReportSpam()
    assert.deepEqual(h.calls, [{ method: 'PUT', url: '/email/reportSpam',
      data: { emailIds: [11], reportCategory: 'other', reportReason: 'older message' } }])
    assert.deepEqual(h.store.mailChange.ids, [11])
    assert.deepEqual(ids(h.view.emailList), [22, 17])
    assert.deepEqual(ids(reader.threadMessages), [17, 22])
    assert.equal(h.store.contentData.email.emailId, 22)
    assert.equal(h.view.total, 2)
    reader.handleReportSpam()
    h.response = receipt(22)
    await reader.submitReportSpam()
    assert.deepEqual(h.calls[1].data.emailIds, [22])
    assert.deepEqual(ids(h.view.emailList), [17])
    assert.equal(h.store.contentData.email, null)
  })
})

test('a stale report dialog or unrelated receipt cannot remove the representative', async () => {
  await withMail('email', [mail(22), mail(11)], async h => {
    const reader = h.reader()
    reader.handleMsgMoreCommand('spam', reader.threadMessages[0])
    h.response = receipt(22)
    await reader.submitReportSpam()
    await flush()
    assert.deepEqual(h.calls[0].data.emailIds, [11])
    assert.deepEqual(h.store.mailChange.ids, [])
    assert.deepEqual(ids(h.view.emailList), [22, 11])
    assert.equal(h.notices.at(-1).type, 'warning')
    reader.handleMsgMoreCommand('spam', reader.threadMessages[0])
    h.store.contentData.email = mail(99)
    await reader.submitReportSpam()
    assert.equal(h.calls.length, 1)
    assert.equal(h.store.contentData.email.emailId, 99)
  })
})

test('spam purge sends the source guard and does not claim a restored message was deleted', async () => {
  await withMail('spam', [mail(11, { isSpam: 1 })], async h => {
    h.response = receipt()
    h.confirm = () => { h.rows = [] }
    await h.view.rightDelete(h.view.list[0], 'spamPurge')
    await flush()
    assert.deepEqual(h.dialogs[0].ids, [11])
    assert.deepEqual(h.calls, [{ method: 'DELETE', url: '/email/delete',
      data: { emailIds: '11', physical: true, fromTrash: undefined, fromSpam: 1 } }])
    assert.deepEqual(h.store.mailChange.ids, [])
    assert.equal(h.notices.at(-1).type, 'warning')
    assert.equal(h.view.total, 0)
  })
})

const trashed = id => mail(id, { isDel: 1 })
for (const entry of ['batch', 'row', 'message', 'thread']) {
  for (const restore of [false, true]) {
    test(`trash ${entry} ${restore ? 'restore' : 'purge'}: cancel is inert, confirmation matches request and count`, async () => {
      await withMail('trash', [trashed(22), trashed(11)], async h => {
        const { view } = h
        const row = view.list[0]
        const reader = ['message', 'thread'].includes(entry) && h.reader()
        const expected = entry === 'message' ? [11] : entry === 'row' ? [22] : [11, 22]
        if (entry === 'batch') view.toggleRow(row, true)
        const invoke = {
          row: () => restore ? view.handleRestore(row) : view.rightDelete(row),
          batch: () => restore ? view.handleBatchRestore() : view.handleDelete(),
          message: () => reader.handleMsgMoreCommand(restore ? 'restore' : 'delete', reader.threadMessages[0]),
          thread: () => restore ? reader.handleRestore() : reader.handleDelete()
        }[entry]
        h.confirm = () => Promise.reject('cancel')
        await invoke()
        assert.deepEqual(h.calls, [])
        assert.deepEqual(ids(view.emailList), [22, 11])
        assert.equal(view.total, 2)
        const dialog = h.dialogs[0]
        assert.deepEqual(dialog.ids, expected)
        assert.equal(dialog.count, `共 ${expected.length} 封`)
        assert.ok(dialog.owners.every(owner => owner.includes('#3') && owner.includes('#8') && owner.includes('alias@example.test')))
        assert.equal(dialog.label, restore ? '恢复' : '永久删除')
        assert.equal(dialog.warning.includes('无法撤销'), !restore)
        h.confirm = null
        h.response = receipt(...expected)
        await invoke()
        assert.deepEqual(h.dialogs[1], dialog)
        assert.deepEqual(h.calls, [restore
          ? { method: 'PUT', url: '/email/restore', data: { emailIds: expected, fromTrash: 1 } }
          : { method: 'DELETE', url: '/email/delete', data: { emailIds: expected.join(','), physical: true, fromTrash: 1 } }])
        assert.deepEqual(h.store.mailChange.ids, expected)
        assert.equal(h.notices.at(-1).type, 'success')
        assert.deepEqual(ids(view.emailList), [22, 11].filter(id => !expected.includes(id)))
        assert.equal(view.total, 2 - expected.length)
        assert.deepEqual(view.selectedIds, [])
        h.rows = h.rows.filter(item => !expected.includes(item.emailId))
        await view.refreshList()
        assert.equal(view.total, 2 - expected.length)
        assert.deepEqual(ids(view.emailList), ids(h.rows))
      })
    })
  }
}

test('changing the selection, owner, filter or page invalidates confirmation without submitting a replacement', async () => {
  for (const change of [h => h.view.toggleAll(false), h => { h.view.emailList[0].accountId++ },
    h => { h.store.searchKeyword = '$user other@example.test' }, h => { h.deactivate(); h.activate() }, h => h.view.refreshList()]) {
    await withMail('all-email', [mail(11), mail(22)], async h => {
      h.view.toggleAll(true)
      h.confirm = () => change(h)
      await h.view.handleDelete()
      assert.deepEqual(h.dialogs[0].ids, [11, 22])
      assert.deepEqual(h.calls, [])
      assert.equal(h.view.total, 2)
      assert.equal(h.notices.at(-1).type, 'warning')
    })
  }
})

test('partial receipt: debit only confirmed IDs, then reconcile concurrent restore and stale cached totals', async () => {
  await withMail('trash', [22, 17, 11].map(trashed), async h => {
    h.view.toggleAll(true)
    h.confirm = () => { h.rows = [trashed(17)] }
    h.response = receipt(11)
    await h.view.handleDelete()
    await flush()
    assert.deepEqual(h.store.mailChange.ids, [11])
    assert.equal(h.notices[0].type, 'warning')
    assert.match(h.notices[0].message, /仅完成 1\/3/)
    assert.deepEqual(ids(h.view.emailList), [17])
    assert.equal(h.view.total, 1)
    assert.deepEqual(h.reads.map(([key]) => key), ['page', '/email/sidebarStats', 'page'])
    h.response = receipt()
    h.confirm = () => { h.rows = [] }
    await h.view.rightDelete(h.view.list[0])
    await flush()
    assert.deepEqual(h.store.mailChange.ids, [])
    assert.match(h.notices.at(-1).message, /未更改任何邮件/)
    assert.equal(h.view.total, 0)
    assert.deepEqual(h.view.emailList, [])
    assert.ok(!h.notices.some(item => item.type === 'success'))
  })
})

test('double click and overlapping row action submit only once, repeated IDs never debit twice', async () => {
  await withMail('trash', [trashed(22), trashed(11)], async h => {
    h.view.toggleAll(true)
    const pending = Promise.withResolvers()
    h.response = pending.promise
    const first = h.view.handleDelete()
    try {
      await h.view.handleDelete()
      await h.view.rightDelete(h.view.list[0])
      assert.equal(h.dialogs.length, 1)
      assert.equal(h.calls.length, 1)
      assert.equal(h.view.total, 2)
    } finally {
      pending.resolve({ affectedCount: 2, affectedIds: [11, 11, 22] })
      await first
    }
    assert.equal(h.view.total, 0)
    assert.deepEqual(h.store.mailChange.ids, [11, 22])
    assert.deepEqual(selectionUtils.removeMailRows(h.view.emailList, [11, 22, 22], h.view.total), { removed: 0, total: 0 })
  })
})

test('business/transport failures or unrelated/inconsistent receipts never authorize removal', async () => {
  for (const response of [undefined, receipt(99), { affectedCount: 2, affectedIds: [11] }, () => Promise.reject(new Error('offline'))]) {
    await withMail('trash', [trashed(11)], async h => {
      h.response = response
      await h.view.rightDelete(h.view.list[0])
      await flush()
      assert.deepEqual(h.store.mailChange.ids, [])
      assert.deepEqual(ids(h.view.emailList), [11])
      assert.equal(h.view.total, 1)
      assert.ok(!h.notices.some(item => item.type === 'success'))
    })
  }
})

test('unexpected owner, mixed live/trash and malformed targets cannot be submitted', async () => {
  for (const rows of [[mail(11, { userId: 99 })], [trashed(11), mail(22)], [mail(11, { accountId: undefined })]]) {
    await withMail('email', rows, async h => {
      h.view.toggleAll(true)
      await h.view.handleDelete()
      assert.deepEqual(h.calls, [])
      assert.deepEqual(h.dialogs, [])
      assert.equal(h.notices[0].type, 'warning')
    })
  }
})

test('admin clear previews immutable ownership, cancels on filter change, submits exact IDs, then re-queries', async () => {
  await withMail('all-email', [mail(22), mail(11)], async h => {
    const admin = h.admin()
    admin.openBathDelete()
    admin.clearParams.subject = 'Notes'
    h.preview = [{ emailId: 11, userId: 3, accountId: 8, accountEmail: 'alias@example.test' }]
    h.confirm = () => { admin.clearParams.subject = 'Changed' }
    await admin.batchDelete()
    assert.deepEqual(h.calls, [])
    assert.equal(h.reads.at(-1)[1].subject, 'Notes')
    assert.deepEqual(h.dialogs[0].ids, [11])
    assert.match(h.dialogs[0].owners[0], /#3.*#8.*alias@example.test/)
    assert.match(h.dialogs[0].warning, /无法撤销/)
    const targets = structuredClone(h.preview)
    h.confirm = () => { h.preview[0].emailId = 22; h.rows = [mail(22)] }
    h.response = receipt(11)
    await admin.batchDelete()
    await flush()
    assert.deepEqual(h.calls, [{ method: 'DELETE', url: '/allEmail/batchDelete', data: { targets } }])
    assert.deepEqual(ids(h.view.emailList), [22])
    assert.equal(h.view.total, 1)
  })
})

test('admin poll uses the same owner, mailbox and direction as the list', async () => {
  await withMail('all-email', [mail(11)], async h => {
    const admin = h.admin()
    admin.sysEmailScroll = h.view
    h.store.searchKeyword = '$sent $user owner@example.test $to alias@example.test'
    await h.view.refreshList()
    await admin.getEmailList(0, 50)
    await h.poll()
    const [[, page], [, poll]] = h.reads.slice(-2)
    assert.equal(poll.incremental, 1)
    assert.equal(poll.emailId, 11)
    assert.equal(poll.type, 'send')
    assert.equal(poll.userEmail, 'owner@example.test')
    assert.equal(poll.accountEmail, 'alias@example.test')
    for (const key of ['type', 'userEmail', 'accountEmail']) assert.equal(page[key], poll[key])
  })
})

for (const ascending of [false, true]) {
  for (const pageFirst of [false, true]) {
    test(`${ascending ? 'ascending' : 'descending'}: ${pageFirst ? 'page before poll' : 'poll before stale page'} never double-counts or skips IDs`, async () => {
      await withMail('email', [], async h => {
        const rows = n => Array.from({ length: n }, (_, i) => mail(ascending ? i + 1 : n - i, { subject: `Mail ${i}` }))
        h.sort = Number(ascending)
        h.page = () => ({ list: rows(52).slice(0, 50), total: 52, latestEmail: { emailId: 52 } })
        await h.view.refreshList()
        const size = pageFirst ? 54 : 52
        const page = { list: rows(size).filter(row => ascending ? row.emailId > 50 : row.emailId < 3), total: size, latestEmail: { emailId: size } }
        h.page = () => page
        const poll = () => pollMailbox({ view: h.view, current: () => true,
          fetchBatch: async cursor => [mail(54), mail(53)].filter(row => row.emailId > cursor) })
        if (pageFirst) {
          await h.view.getEmailList()
          assert.equal(h.view.total, 54)
          assert.equal(h.view.latestEmail.emailId, 52)
          await poll()
        } else {
          const pending = Promise.withResolvers()
          h.page = cursor => cursor === 52
            ? { list: rows(54).slice(-2), total: 54, latestEmail: { emailId: 54 } }
            : pending.promise
          const loading = h.view.getEmailList()
          try { await poll() } finally { pending.resolve(page); await loading }
          if (ascending) assert.deepEqual(h.reads.at(-1), ['page', 52], 'the short stale page needs a continuation, not a manual refresh')
        }
        await poll()
        assert.equal(h.view.total, 54)
        assert.deepEqual(ids(h.view.emailList), ids(rows(54)))
        assert.equal(h.view.latestEmail.emailId, 54)
        assert.equal(h.view.addItem(mail(54), true), false)
        assert.equal(h.view.total, 54)
        h.view.toggleAll(true)
        assert.equal(h.view.selectedIds.length, 54)
        h.response = receipt(...h.view.selectedIds)
        await h.view.handleDelete()
        assert.equal(h.dialogs[0].ids.length, 54)
        assert.equal(h.view.total, 0)
        assert.deepEqual(h.view.emailList, [])
      })
    })
  }
}

test('cached trash re-queries older arrivals on activation; stale sidebar responses cannot overwrite newer totals', async () => {
  await withMail('trash', [trashed(22)], async h => {
    h.deactivate()
    h.rows.push(trashed(11))
    h.store.applyMailChange({ ids: [11], viewKey: Symbol(), recheck: false })
    await nextTick()
    assert.equal(h.view.total, 1)
    h.activate()
    await flush()
    assert.equal(h.view.total, 2)
    assert.deepEqual(ids(h.view.emailList), [22, 11])
    const stale = Promise.withResolvers()
    h.stats = () => stale.promise
    const before = h.store.refreshSidebarStats()
    try {
      h.stats = () => ({ trashUnread: 2 })
      await h.store.refreshSidebarStats()
    } finally {
      stale.resolve({ trashUnread: 1 })
      await before
    }
    assert.equal(h.store.sidebarStats.trashUnread, 2)
  })
})

test('all six locales render distinct actions, scope, irreversibility and receipt counts', () => {
  for (const locale of ['zh', 'zh-Hant', 'en', 'es', 'fr', 'nl']) {
    const translate = (key, params = {}) => {
      assert.equal(i18n.global.te(key, locale), true, `${locale}: ${key}`)
      return i18n.global.t(key, params, { locale })
    }
    const labels = ['trash', 'purge', 'restore'].flatMap(kind => ['thread', 'single', 'selection'].map(scope =>
      actions.mailActionLabel(translate, kind, scope)))
    assert.equal(new Set(labels).size, 9)
    for (const key of ['mailActionPartial', 'mailActionDone']) {
      const label = translate(key, { action: labels[0], count: 2, total: 3 })
      assert.ok(label.includes(labels[0]) && label.includes('2/3'))
    }
    for (const key of ['mailTargetsChanged', 'mailActionUnknown', 'mailActionNone', 'mailPermanentWarning', 'mailPreviewTargets']) {
      assert.ok(translate(key, { action: labels[1] }))
    }
    assert.match(translate('mailTargetId', { id: 11 }), /11/)
  }
})
