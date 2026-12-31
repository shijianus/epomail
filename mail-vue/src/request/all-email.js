import http from '@/axios/index.js';

export function allEmailList(params) {
    return http.get('/allEmail/list', {params: {...params}})
}

export function allEmailDelete(targets) {
    return http.delete('/allEmail/delete', {data: {targets}})
}

export function allEmailBatchPreview(params) {
    return http.get('/allEmail/batchDelete', {params: {...params}})
}

export function allEmailBatchDelete(targets) {
    return http.delete('/allEmail/batchDelete', {data: {targets}})
}

export function allEmailLatest(emailId, filters = {}) {
    return http.get('/allEmail/latest', {params: {...filters, emailId, incremental: 1}, noMsg: true, timeout: 35 * 1000})
}
