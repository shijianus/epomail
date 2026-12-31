import { h } from 'vue'
import { getThreadKey, mailboxAddress } from './thread-utils.js'

export function deletionKind(type, message) {
  if (type === 'all-email') return 'admin'
  if (type === 'draft') return 'draft'
  // Search results may come from a different folder. The displayed label,
  // confirmation and server guard must agree on the actual message state.
  if (message?.isDel == null ? type === 'trash' : Number(message.isDel) === 1) return 'purge'
  return 'trash'
}

export function mailActionLabel(t, kind, scope) {
  const action = kind === 'restore' ? t('restore') : kind === 'trash' ? t('mailMoveToTrash')
    : kind === 'draft' ? t('delete') : t('mailDeleteForever')
  if (scope === 'thread') return t('mailActionThread', { action })
  if (scope === 'single') return t('mailActionSingle', { action })
  if (scope === 'selection') return t('mailActionSelection', { action })
  return action
}

const validOwner = value => Number.isSafeInteger(value) && value >= 0

// Copy only the values used for confirmation and submission. Never bind a
// confirmation to a mutable row, a live selection or an admin filter.
function snapshot(messages, kind, user, fromTrash, scope) {
  if (!Array.isArray(messages) || !messages.length) return null
  if (scope === 'single' && messages.length !== 1) return null
  if (scope === 'thread' && messages.some(item => getThreadKey(item) !== getThreadKey(messages[0]))) return null
  const targets = new Map()
  const admin = kind === 'admin' || kind === 'adminFilter'
  for (const item of messages) {
    if (!item || item.expand) return null
    const { emailId, userId, accountId } = item
    if (!Number.isSafeInteger(emailId) || emailId <= 0 || !validOwner(userId) || !validOwner(accountId)) return null
    if (!admin && (!userId || !accountId || userId !== user.userId)) return null
    const trashed = Number(item.isDel) === 1
    if ((fromTrash || kind === 'purge') && !trashed) return null
    if ((kind === 'trash' || (kind === 'restore' && !fromTrash)) && trashed) return null
    if (kind === 'spamPurge' && (trashed || Number(item.isSpam) !== 1)) return null
    const target = Object.freeze({
      emailId, userId, accountId,
      accountEmail: mailboxAddress(item), userEmail: item.userEmail || (!admin && user.email) || '',
      subject: kind === 'adminFilter' ? null : item.subject || '', trashed
    })
    if (targets.has(emailId) && JSON.stringify(targets.get(emailId)) !== JSON.stringify(target)) return null
    targets.set(emailId, target)
  }
  return Object.freeze([...targets.values()])
}

function confirmation(t, targets, irreversible) {
  return h('div', { class: 'mail-action-summary' }, [
    h('strong', t('emailCount', { total: targets.length })),
    irreversible && h('div', { class: 'mail-action-warning' }, t('mailPermanentWarning')),
    h('div', { class: 'mail-action-targets', tabindex: 0 }, targets.map(target =>
      h('div', { 'data-mail-target': target.emailId }, [
        h('strong', t('mailTargetId', { id: target.emailId })),
        target.subject !== null && h('div', [t('subject') + ': ', h('bdi', target.subject || t('noSubject'))]),
        h('div', [t('user') + ` #${target.userId} `, h('bdi', target.userEmail)]),
        h('div', [t('selectEmail') + ` #${target.accountId} `, h('bdi', target.accountEmail)])
      ])
    ))
  ])
}

function submit(api, kind, targets, fromTrash) {
  const ids = targets.map(target => target.emailId)
  switch (kind) {
    case 'adminFilter': return api.batchDelete(targets.map(({ emailId, userId, accountId, accountEmail }) =>
      ({ emailId, userId, accountId, accountEmail })))
    case 'admin': return api.delete(targets.map(({ emailId, userId, accountId }) => ({ emailId, userId, accountId })))
    case 'restore': return api.restore(ids, fromTrash)
    case 'purge': return api.delete(ids, true, true)
    case 'spamPurge': return api.delete(ids, true, false, true)
    case 'trash': return api.delete(ids, false, false)
  }
}

// Axios resolves business data directly. A missing, inconsistent or unrelated
// receipt cannot authorize a local removal, even for an HTTP 200 response.
export function affectedMail(data, targets) {
  if (!Array.isArray(data?.affectedIds)) return null
  const requested = new Set(targets.map(target => target.emailId))
  const ids = [...new Set(data.affectedIds)]
  if (data.affectedCount !== ids.length || ids.some(id => !requested.has(id))) return null
  return ids
}

const pending = new WeakSet()

export async function performMailAction({ kind, scope, getMessages, fromTrash = false }, context) {
  const { store, user, t, confirm, notify, api, current, viewKey, sameSession } = context
  if (pending.has(store) || !current()) return
  pending.add(store)
  const warn = message => notify({ message, type: 'warning', plain: true })
  const preview = kind === 'adminFilter'
  const freeze = messages => snapshot(messages, kind, user, fromTrash, scope)
  try {
    const messages = preview ? await getMessages() : getMessages()
    if (!current()) return
    const action = mailActionLabel(t, kind)
    if (preview && Array.isArray(messages) && !messages.length) return warn(t('mailActionNone', { action }))
    const targets = freeze(messages)
    if (!targets) return warn(t('mailTargetsChanged'))
    const irreversible = kind !== 'restore' && kind !== 'trash'
    // Element Plus hides a box on hashchange without resolving or rejecting
    // its promise. Release the pending action even if the user never clicks.
    let cancelNavigation
    const navigated = new Promise(resolve => { cancelNavigation = () => resolve(false) })
    globalThis.addEventListener?.('hashchange', cancelNavigation, { once: true })
    try {
      const dialog = confirm(confirmation(t, targets, irreversible), mailActionLabel(t, kind, scope), {
        customClass: irreversible ? 'mail-action-confirm high-risk-modal' : 'mail-action-confirm',
        confirmButtonClass: irreversible ? 'btn-danger-confirm' : '',
        confirmButtonText: action, cancelButtonText: t('cancel'),
        type: irreversible ? 'warning' : 'info', closeOnClickModal: false, autofocus: false
      })
      if (!await Promise.race([Promise.resolve(dialog).then(() => true), navigated])) return
    } catch { return } // Cancel, Escape or close: no request or local mutation.
    finally { globalThis.removeEventListener?.('hashchange', cancelNavigation) }
    if (!current() || (!preview && JSON.stringify(targets) !== JSON.stringify(freeze(getMessages())))) {
      return warn(t('mailTargetsChanged'))
    }
    let ids
    try {
      ids = affectedMail(await submit(api, kind, targets, fromTrash), targets)
    } finally {
      // Even a no-op can mean another tab just restored a message. Re-read
      // the server on ambiguous, partial and stale responses, never debit
      // anything except the distinct IDs confirmed by this receipt.
      if (sameSession()) {
        store.applyMailChange({ ids: ids || [], viewKey, recheck: preview || ids?.length !== targets.length || !current() })
        store.refreshSidebarStats()
      }
    }
    if (!sameSession()) return
    if (!ids) {
      notify({ message: t('mailActionUnknown'), type: 'error', plain: true })
      return
    }
    if (!ids.length) return warn(t('mailActionNone', { action }))

    const params = { action, count: ids.length, total: targets.length }
    if (ids.length === targets.length) {
      notify({ message: t('mailActionDone', params), type: 'success', plain: true })
    } else {
      warn(t('mailActionPartial', params))
    }
    return ids
  } catch {
    // The HTTP interceptor reports business and transport errors. Never infer
    // success from the request or remove the requested IDs on rejection.
  } finally {
    pending.delete(store)
  }
}
