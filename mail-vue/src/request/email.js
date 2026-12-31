import http from '@/axios/index.js';
import { clearComposeIdempotencyKey, idempotencyKeyForCompose } from '@/utils/tab-session.js';

export function emailList(accountId, allReceive, emailId, timeSort, size, type, folder, keyword) {
    return http.get('/email/list', {params: {accountId, allReceive, emailId, timeSort, size, type, folder, keyword,
        countTotal: emailId && keyword ? 0 : undefined}})
}

export function emailDelete(emailIds, physical = false, fromTrash = false, fromSpam = false) {
    const ids = Array.isArray(emailIds) ? emailIds.join(',') : emailIds
    const params = {emailIds: ids, physical, fromTrash: fromTrash ? 1 : undefined}
    if (fromSpam) params.fromSpam = 1
    return http.delete('/email/delete', {params})
}

export function emailSpam(emailIds, isSpam) {
    return http.put('/email/spam', {emailIds, isSpam})
}

export function emailSnooze(emailIds, time, endTime) {
    return http.put('/email/snooze', {emailIds, time, endTime})
}

export function emailRestore(emailIds, fromTrash = false) {
    return http.put('/email/restore', {emailIds, fromTrash: fromTrash ? 1 : undefined})
}

export function emailReportNotSpam(emailIds) {
    return http.put('/email/reportNotSpam', {emailIds})
}

export function emailReportSpam(emailIds, options = {}) {
    return http.put('/email/reportSpam', {
        emailIds,
        reportCategory: options.reportCategory,
        reportReason: options.reportReason
    });
}

export function emailSetLabels(emailId, labels) {
    return http.put('/email/labels', {emailId, labels})
}

export function emailTranslate(params, config = {}) {
    return http.post('/email/translate', params, { noMsg: true, timeout: 90 * 1000, ...config })
}

export function emailLatest(emailId, accountId, allReceive, folder, keyword) {
    return http.get('/email/latest', {params: {emailId, accountId, allReceive, folder, keyword: keyword || undefined, incremental: 1}, noMsg: true, timeout: 35 * 1000})
}

export function emailRead(emailIds, unread) {
    return http.put('/email/read', {emailIds, unread})
}

const composeKeyState = new WeakMap();

export function emailSendStatus(accountId, idempotencyKey) {
    return http.get('/email/send-status', { params: { accountId, idempotencyKey }, noMsg: true })
}

export function emailSend(form,progress, options = {}) {
    const idempotencyKey = options.idempotencyKey || idempotencyKeyForCompose(form, composeKeyState);
    return http.post('/email/send', { ...form, idempotencyKey },{
        headers: { 'Idempotency-Key': idempotencyKey },
        onUploadProgress: (e) => {
            progress?.(e)
        },
        noMsg: true
    }).then(result => {
        // A successful response closes this compose attempt. If the caller
        // retries after an exception, the WeakMap entry remains and reuses the
        // same key; after success, the next send receives a fresh key.
        clearComposeIdempotencyKey(form, composeKeyState);
        return result;
    })
}
export function emailSearchSuggestions(params) {
    return http.get('/email/searchSuggestions', { params, noMsg: true })
}

export function emailAnalytics() {
  return http.get('/email/analytics')
}

export function emailSidebarStats() {
    return http.get('/email/sidebarStats', { noMsg: true })
}

export function emailGet(identifier) {
    if (typeof identifier === 'object' && identifier !== null) {
        return http.get('/email/get', { params: identifier });
    }
    if (typeof identifier === 'number' || /^\d+$/.test(String(identifier))) {
        return http.get('/email/get', { params: { emailId: identifier } });
    }
    return http.get('/email/get', { params: { hash: identifier } });
}

