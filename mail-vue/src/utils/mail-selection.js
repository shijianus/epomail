import { computed, reactive } from 'vue'
import { mailboxAddress } from './thread-utils.js'

// A refreshed or virtualized row must not inherit a previous owner's check.
export function useMailSelection(rows, isDraft) {
  const selected = reactive(new Map())
  const rowId = row => isDraft ? row.draftId : row.emailId
  const owner = row => isDraft ? 'draft' : JSON.stringify([
    row.userId, row.accountId, row.userEmail, mailboxAddress(row), Number(row.isDel) === 1
  ])
  const members = row => row.expand ? [] : (!isDraft && row.threadEmails || [row])
  const messages = computed(() => {
    const result = new Map()
    for (const row of rows.value) {
      for (const message of members(row)) {
        const id = rowId(message)
        if (id == null) continue
        // Never resolve an ambiguous ID by whichever owner happened to load last.
        if (result.has(id) && (!result.get(id) || owner(result.get(id)) !== owner(message))) result.set(id, null)
        else result.set(id, message)
      }
    }
    return result
  })
  const ids = computed(() => [...messages.value.keys()])
  const checked = item => !!item && selected.get(rowId(item)) === owner(item)
  const selectedIds = computed(() => ids.value.filter(id => checked(messages.value.get(id))))
  const selectedMessages = computed(() => selectedIds.value.map(id => messages.value.get(id)))
  const checkAll = computed(() => ids.value.length > 0 && selectedIds.value.length === ids.value.length)
  const isIndeterminate = computed(() => selectedIds.value.length > 0 && !checkAll.value)

  function rowChecked(row) {
    const items = members(row)
    return items.length > 0 && items.every(checked)
  }
  function rowMixed(row) {
    return !rowChecked(row) && members(row).some(checked)
  }
  function toggleRow(row, value) {
    for (const item of members(row)) {
      const id = rowId(item)
      if (!messages.value.get(id)) continue
      if (value) selected.set(id, owner(item))
      else selected.delete(id)
    }
  }
  function toggleAll(value) {
    selected.clear()
    if (value) for (const [id, item] of messages.value) if (item) selected.set(id, owner(item))
  }
  function deselect(ids) {
    for (const id of ids) selected.delete(id)
  }
  return { rowId, rowChecked, rowMixed, checkAll, isIndeterminate, selectedIds, selectedMessages, toggleRow, toggleAll, deselect }
}

// A page and an incremental poll can contain the same message. Keep exactly
// one row and debit a total only for distinct IDs actually present here.
export function newMailRows(rows, page) {
  const seen = new Set(rows.map(item => item.emailId))
  return page.filter(({ emailId }) => {
    if (seen.has(emailId)) return false
    seen.add(emailId)
    return true
  })
}

export function removeMailRows(rows, ids, total) {
  const targets = new Set(ids)
  const removed = new Set()
  for (let i = rows.length - 1; i >= 0; i--) {
    const id = rows[i].emailId
    if (targets.has(id)) {
      removed.add(id)
      rows.splice(i, 1)
    }
  }
  return { removed: removed.size, total: Math.max(0, total - removed.size) }
}
