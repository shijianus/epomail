import { EmailUnreadEnum } from '../enums/email-enum.js'

/**
 * Normalizes an email subject by iteratively stripping reply/forward prefixes
 * and bracketed tags to ensure all messages in a conversation map to the same thread.
 *
 * @param {string} subject
 * @returns {string} Normalized subject in lowercase
 */
export function normalizeSubject(subject) {
  let s = (subject || '').trim();
  let prev = '';
  while (s && s !== prev) {
    prev = s;
    s = s.replace(/^(re|fwd|fw|回复|转发|轉發|aw|wg|vs|sv)[:：\s]+/gi, '')
         .replace(/^(\[[^\]]+\]|\([^\)]+\))[:：\s]*/g, '')
         .trim();
  }
  return s.toLowerCase();
}

export function mailboxAddress(item) {
  return item.accountEmail || (item.type === 1 ? item.sendEmail : item.toEmail) || ''
}

// Both explicit and guessed conversations are local to a user AND mailbox.
// Without a trustworthy partition keep the message on its own. Never fold a
// trashed result into a live row (a search can include both).
export function getThreadKey(item) {
  if (!item || item.expand) return null
  const user = item.userId > 0 ? item.userId : item.userEmail?.trim().toLowerCase()
  const box = item.accountId > 0 ? item.accountId : mailboxAddress(item).trim().toLowerCase()
  if (!user || !box) return `id_${item.emailId}`
  const subject = normalizeSubject(item.subject)
  const sender = (item.sendEmail || '').trim().toLowerCase()
  const key = item.threadId ? `thread_${item.threadId}` : subject ? `subj_${subject}`
    : sender ? `sender_${sender}` : `id_${item.emailId}`
  return JSON.stringify([user, box, Number(item.isDel) === 1, key])
}

function chronological(a, b) {
  return new Date(a.createTime || 0) - new Date(b.createTime || 0) || a.emailId - b.emailId
}

// The admin drawer displays a single message, not a conversation. Its
// checkbox and quick actions must have the same scope as the drawer.
export function aggregateThreads(items, type, conversationView) {
  if (type === 'draft') return items
  if (!conversationView || type === 'all-email') {
    return items.map(item => item.expand ? item : { ...item, threadCount: 1, threadEmails: [item] })
  }
  const groups = new Map()
  const rows = []
  for (const item of items) {
    if (item.expand) {
      groups.clear()
      rows.push(item)
      continue
    }
    const key = getThreadKey(item)
    if (!groups.has(key)) {
      const members = []
      groups.set(key, members)
      rows.push(members)
    }
    groups.get(key).push(item)
  }
  return rows.map(members => {
    if (members.expand) return members
    members.sort(chronological)
    const row = { ...members.at(-1), threadCount: members.length, threadEmails: members }
    if (members.some(item => item.unread === EmailUnreadEnum.UNREAD)) row.unread = EmailUnreadEnum.UNREAD
    if (members.some(item => item.isStar)) row.isStar = 1
    return row
  })
}

export function readerThread(email, list, conversationView) {
  if (!conversationView) return [email]
  const key = getThreadKey(email)
  const members = new Map([[email.emailId, email]])
  for (const item of email.threadEmails || list || []) {
    if (key && key === getThreadKey(item)) members.set(item.emailId, item)
  }
  return [...members.values()].sort(chronological)
}
