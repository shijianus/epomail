import http from '@/axios/index.js'

export function analysisEcharts(timeZone, signal) {
    return http.get('/analysis/echarts', { params: { timeZone }, signal });
}