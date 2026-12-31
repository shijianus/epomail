<template>
  <div v-if="analysisLoading" class="analysis-loading">
    <loading/>
  </div>
  <el-scrollbar v-else style="height: 100%;">
    <div class="analysis" :key="boxKey">
      <div class="number">
        <div class="number-item">
          <div class="top">
            <div class="left">
              <div>{{ $t('totalReceived') }}</div>
              <div>
                <el-statistic :formatter="formatAnalysisInteger" :value="receiveData"/>
              </div>
            </div>
            <div class="right">
              <div class="count-icon">
                <Icon icon="hugeicons:mailbox-01" width="25" height="25"></Icon>
              </div>
            </div>
          </div>
          <div class="delete-ratio">
            <div>{{ $t('active') }} <span class="normal">{{ formatAnalysisInteger(numberCount.normalReceiveTotal) }}</span></div>
            <div>{{ $t('deleted') }} <span class="deleted">{{ formatAnalysisInteger(numberCount.delReceiveTotal) }}</span></div>
          </div>
        </div>
        <div class="number-item">
          <div class="top">
            <div class="left">
              <div>{{ $t('totalSent') }}</div>
              <div>
                <el-statistic :formatter="formatAnalysisInteger" :value="sendData"/>
              </div>
            </div>
            <div class="right">
              <div class="count-icon">
                <Icon icon="cil:send" width="25" height="25"></Icon>
              </div>
            </div>
          </div>
          <div class="delete-ratio">
            <div>{{ $t('active') }} <span class="normal">{{ formatAnalysisInteger(numberCount.normalSendTotal) }}</span></div>
            <div>{{ $t('deleted') }} <span class="deleted">{{ formatAnalysisInteger(numberCount.delSendTotal) }}</span></div>
          </div>
        </div>
        <div class="number-item">
          <div class="top">
            <div class="left">
              <div style="font-weight: 600;">{{ $t('systemInterceptRate') }}</div>
              <div>
                <el-statistic :formatter="formatAnalysisPercent" :value="interceptRateData"/>
              </div>
            </div>
            <div class="right">
              <div class="count-icon">
                <Icon icon="mdi:shield-alert" width="23" height="23"></Icon>
              </div>
            </div>
          </div>
          <div class="delete-ratio">
            <div>{{ $t('spamEmails') }} <span style="color: #E6A23C; font-weight: 600;">{{ formatAnalysisInteger(numberCount.interceptReceiveTotal || 0) }}</span></div>
            <div>{{ $t('interceptedEmails') }} <span style="color: #f56c6c; font-weight: 600;">{{ formatAnalysisInteger(numberCount.hardInterceptTotal || 0) }}</span></div>
          </div>
        </div>
        <div class="number-item">
          <div class="top">
            <div class="left">
              <div>{{ $t('totalUsers') }}</div>
              <div>
                <el-statistic :formatter="formatAnalysisInteger" :value="userData"/>
              </div>
            </div>
            <div class="right">
              <div class="count-icon">
                <Icon icon="iconoir:user" width="25" height="25"></Icon>
              </div>
            </div>
          </div>
          <div class="delete-ratio">
            <div>{{ $t('active') }} <span class="normal">{{ formatAnalysisInteger(numberCount.normalUserTotal) }}</span></div>
            <div>{{ $t('deleted') }} <span class="deleted">{{ formatAnalysisInteger(numberCount.delUserTotal) }}</span></div>
          </div>
        </div>
      </div>
      <section v-if="transportChecks" class="transport-checks">
        <strong>{{ $t('transportSamples', { day: transportChecks.day, count: formatAnalysisInteger(transportChecks.H + transportChecks.C + transportChecks.U) }) }}</strong>
        <span>{{ $t('transportCoverage', { rate: sampleRate(transportChecks.coverage) }) }}</span>
        <span>{{ $t('transportUnknownRate', { rate: sampleRate(transportChecks.unknownRate) }) }}</span>
      </section>
      <div class="picture">
        <div class="picture-item">
          <div class="title" style="display: flex;justify-content: space-between;">
            <span>{{ $t('emailSource') }}</span>
            <span class="source-button" v-if="false">
              <el-radio-group v-model="checkedSourceType">
                <el-radio-button :label="$t('sender')" value="sender"/>
                <el-radio-button :label="$t('emailAccount')" value="email"/>
              </el-radio-group>
            </span>
          </div>
          <div class="sender-pie">

          </div>
        </div>
        <div class="picture-item">
          <div class="title">{{ $t('userGrowth') }}</div>
          <div class="increase-line">

          </div>
        </div>
      </div>
      <div class="picture-cs">
        <div class="picture-cs-item">
          <div class="title">{{ $t('emailGrowth') }}</div>
          <div class="email-column"></div>
        </div>
        <div class="picture-cs-item">
          <div class="title">{{ $t('sentToday') }}</div>
          <div class="send-count"></div>
        </div>
      </div>
      <div class="picture-cs picture-ai">
        <div class="picture-cs-item">
          <div class="title" style="display: flex; justify-content: space-between; align-items: center;">
            <span>{{ $t('aiCallAndTokenTrend') }}</span>
            <span class="ai-stat-badge" v-if="aiTotalStats.calls > 0">{{ $t('fifteenDaysTotalCalls', { calls: formatAnalysisInteger(aiTotalStats.calls), tokens: formatAnalysisCompact(aiTotalStats.tokens) }) }}</span>
          </div>
          <div class="ai-usage-line"></div>
        </div>
        <div class="picture-cs-item">
          <div class="title">{{ $t('aiModelUsageDistribution') }}</div>
          <div class="ai-model-pie"></div>
        </div>
      </div>
    </div>
  </el-scrollbar>
</template>

<script setup>
import {Icon} from "@iconify/vue";
import {useTransition} from "@vueuse/core";
import {defineOptions, onActivated, onDeactivated, onMounted, onBeforeUnmount, reactive, ref, watch, computed, nextTick} from "vue";
import echarts from "@/echarts/index.js";
import {analysisEcharts} from "@/request/analysis.js";
import {useUiStore} from "@/store/ui.js";
import {debounce} from "lodash-es";
import loading from "@/components/loading/index.vue";
import {useRoute} from "vue-router";
import {useI18n} from 'vue-i18n';
import {formatUiDate, formatUiNumber} from '@/utils/ui-locale.js';

defineOptions({
  name: 'analysis'
})

const {t, locale} = useI18n();
const route = useRoute();

const formatAnalysisInteger = value => formatUiNumber(value, locale.value, {maximumFractionDigits: 0});
const formatAnalysisPercent = value => formatUiNumber(value === null || value === undefined || value === '' ? null : Number(value) / 100, locale.value, {style: 'percent', maximumFractionDigits: 1});
// These values are calendar-day buckets, not instants in the viewer's time zone.
const formatAnalysisDate = value => formatUiDate(value, locale.value, {month: 'numeric', day: 'numeric', timeZone: 'UTC'});
const formatAnalysisCompact = value => formatUiNumber(value, locale.value, {notation: 'compact', maximumFractionDigits: 2});
const uiStore = useUiStore()
const checkedSourceType = ref('sender')
const transportChecks = ref(null)
const sampleRate = value => value == null ? t('transportNoSamples') : formatUiNumber(value, locale.value, {style: 'percent', maximumFractionDigits: 1})
const receiveTotal = ref(0)
const sendTotal = ref(0)
const interceptRate = ref(0)
const userTotal = ref(0)
const analysisLoading = ref(true)

const numberCount = reactive({
  normalReceiveTotal: 0,
  normalSendTotal: 0,
  delReceiveTotal: 0,
  delSendTotal: 0,
  interceptReceiveTotal: 0,
  delUserTotal: 0,
  normalUserTotal: 0,
  hardInterceptTotal: 0
})

const receiveData = useTransition(receiveTotal, {
  duration: 1500,
})

const sendData = useTransition(sendTotal, {
  duration: 1500,
})

const interceptRateData = useTransition(interceptRate, {
  duration: 1500,
})

const userData = useTransition(userTotal, {
  duration: 1500,
})

const senderData = ref(null)
const userLineData = reactive({
  xdata: [],
  sdata: []
})

const emailColumnData = {
  receiveData: [],
  sendData: [],
  daysData: []
}

const aiLineData = reactive({
  xdata: [],
  calls: [],
  tokens: []
})
const aiModelData = ref([])
const aiTotalStats = reactive({
  calls: 0,
  tokens: 0
})

const topic = computed(() => ({
  color: uiStore.dark ? '#E5EAF3' : '#303133',
  background: uiStore.dark ? '#141414' : '#FFFFFF',
  borderColor: uiStore.dark ? '#141414' : '#FFFFFF',
  scaleLineColor: uiStore.dark ? '#636466' : '#CDD0D6',
  crossColor: uiStore.dark ? '#8D9095' : '#A8ABB2',
  axisColor: uiStore.dark ? '#A3A6AD' : '#909399',
  splitLineColor: uiStore.dark ? '#58585B' : '#D4D7DE',
  gaugeSplitLine: uiStore.dark ? '#CFD3DC' : '#606266',
  containerBackground: uiStore.dark ? '#6C6E72' : '#E6EBF8'
}))
let daySendTotal = 0
let senderPie = null
let increaseLine = null
let emailColumn = null
let sendGauge = null
let aiUsageLine = null
let aiModelPie = null
let analysisRequest
let midnightTimer
let boxKey = ref(0)
let senderPieLeft = window.innerWidth < 500 ? `${window.innerWidth - 110}` : '72%'

function loadAnalysis() {
  analysisRequest?.abort()
  analysisRequest = new AbortController()
  const { signal } = analysisRequest
  transportChecks.value = null
  clearTimeout(midnightTimer)
  const nextDay = new Date()
  nextDay.setUTCHours(24, 0, 0, 0)
  midnightTimer = setTimeout(loadAnalysis, nextDay.getTime() - Date.now())
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  analysisEcharts(timeZone, signal).then(data => {
    if (signal.aborted) return
    if (!data || !data.numberCount) {
      analysisLoading.value = false;
      return;
    }
    transportChecks.value = data.transportChecks || null
    receiveTotal.value = data.numberCount.receiveTotal || 0
    sendTotal.value = data.numberCount.sendTotal || 0
    userTotal.value = data.numberCount.userTotal || 0
    numberCount.normalReceiveTotal = data.numberCount.normalReceiveTotal || 0
    numberCount.normalSendTotal = data.numberCount.normalSendTotal || 0
    numberCount.normalUserTotal = data.numberCount.normalUserTotal || 0
    numberCount.delReceiveTotal = data.numberCount.delReceiveTotal || 0
    numberCount.delSendTotal = data.numberCount.delSendTotal || 0
    numberCount.delUserTotal = data.numberCount.delUserTotal || 0
    numberCount.interceptReceiveTotal = data.numberCount.interceptReceiveTotal || 0
    numberCount.hardInterceptTotal = data.numberCount.hardInterceptTotal || 0
    senderData.value = (data.receiveRatio?.nameRatio || []).map(item => {
      return {
        name: item.name || ' ',
        value: item.total || 0,
        isSpam: item.isSpam
      }
    })

    userLineData.xdata = (data.userDayCount || []).map(item => item.date);
    userLineData.sdata = (data.userDayCount || []).map(item => item.total || 0)

    emailColumnData.daysData = (data.emailDayCount?.receiveDayCount || []).map(item => item.date)
    emailColumnData.receiveData = (data.emailDayCount?.receiveDayCount || []).map(item => item.total || 0)
    emailColumnData.sendData = (data.emailDayCount?.sendDayCount || []).map(item => item.total || 0)
    emailColumnData.interceptData = (data.emailDayCount?.interceptDayCount || []).map(item => item.total || 0)

    if (data.aiAnalytics) {
      aiLineData.xdata = (data.aiAnalytics.dayCount || []).map(item => item.date);
      aiLineData.calls = (data.aiAnalytics.dayCount || []).map(item => item.calls || 0);
      aiLineData.tokens = (data.aiAnalytics.dayCount || []).map(item => item.tokens || 0);
      aiTotalStats.calls = data.aiAnalytics.totalCalls || 0;
      aiTotalStats.tokens = data.aiAnalytics.totalTokens || 0;
      aiModelData.value = data.aiAnalytics.modelRatio || [];
    }

    // 计算拦截率
    const totalRecvWithHard = receiveTotal.value + numberCount.hardInterceptTotal;
    if (totalRecvWithHard > 0) {
      interceptRate.value = Number((((data.numberCount.interceptReceiveTotal || 0) + numberCount.hardInterceptTotal) / totalRecvWithHard * 100).toFixed(1));
    } else {
      interceptRate.value = 0;
    }

    daySendTotal = data.daySendTotal || 0
    analysisLoading.value = false
    initPicture();
  }).catch(err => {
    if (signal.aborted) return
    console.error('Failed to load analysisEcharts:', err);
    analysisLoading.value = false;
  })
}

function activateAnalysis() {
  if (analysisRequest) return
  window.addEventListener('resize', resizeAnalysis)
  setStyle()
  loadAnalysis()
}

function stopAnalysis() {
  window.removeEventListener('resize', resizeAnalysis)
  analysisRequest?.abort()
  analysisRequest = undefined
  clearTimeout(midnightTimer)
  transportChecks.value = null
  widthChange.cancel()
}

onMounted(activateAnalysis)
onActivated(activateAnalysis)
onDeactivated(stopAnalysis)
onBeforeUnmount(stopAnalysis)

const widthChange = debounce(initPicture, 500, {
  leading: false,
  trailing: true
})


watch(() => uiStore.asideShow, () => {
  if (window.innerWidth > 1024) {
    widthChange()
  }
})

function resizeAnalysis() {
  setStyle()
  widthChange()
}

const isAnalysisRoute = () => {
  return ['analysis', 'manage-analysis'].includes(route.name) ||
         (route.path && (route.path.includes('analysis') || route.path.includes('analytics')));
}

watch(() => uiStore.dark, () => {
  if (!isAnalysisRoute()) return
  initPicture()
})

watch(locale, () => {
  if (!analysisLoading.value) initPicture();
});

function initPicture() {
  if (!isAnalysisRoute()) return
  boxKey.value++
  nextTick(() => {
    setTimeout(() => {
      createSenderPie()
      createIncreaseLine()
      createEmailColumnChart();
      createSendGauge();
      createAiUsageLine();
      createAiModelPie();
    }, 50)
  })
}

function setStyle() {
  senderPieLeft = window.innerWidth < 500 ? `${window.innerWidth - 110}` : '72%'
  emailColumnData.barWidth = window.innerWidth > 767 ? '40%' : '60%'
}

const measureCtx = document.createElement('canvas').getContext('2d');
measureCtx.font = '12px sans-serif';

function truncateTextByWidth(text, maxWidth = 140) {

  let width = measureCtx.measureText(text).width;
  if (width <= maxWidth) return text;

  let result = '';
  for (let i = 0; i < text.length; i++) {
    result += text[i];
    if (measureCtx.measureText(result + '…').width > maxWidth) {
      return result.slice(0, -1) + '…';
    }
  }
  return text;
}

function createSenderPie() {
  const dom = document.querySelector(".sender-pie");
  if (!dom) return;

  if (senderPie) {
    senderPie.dispose()
  }
  senderPie = echarts.init(dom)
  let option = {
    tooltip: {
      trigger: 'item',
      textStyle: {
        color: topic.value.color
      },
      backgroundColor: topic.value.background,
      formatter: params => {
        return `${params.marker} ${params.name}: ${formatAnalysisInteger(params.value)} (${formatAnalysisPercent(params.percent)})`;
      }
    },
    legend: {
      type: 'scroll',
      orient: 'vertical',
      left: '10',
      top: '20',
      textStyle: {
        color: topic.value.color
      },
      formatter: function (name) {
        return truncateTextByWidth(name)
      }
    },
    series: [
      {
        data: (senderData.value || []).map(item => {
          if (item.isSpam === 1) {
            return {
              ...item,
              itemStyle: {
                shadowBlur: 10,
                shadowColor: 'rgba(245, 108, 108, 0.5)',
                decal: {
                  symbol: 'rect',
                  color: 'rgba(255, 255, 255, 0.4)',
                  dashArrayX: [1, 0],
                  dashArrayY: [2, 5],
                  rotation: Math.PI / 4
                }
              }
            }
          }
          return item;
        }),
        name: '',
        type: 'pie',
        radius: ['40%', '65%'],
        center: [senderPieLeft, '45%'],
        avoidLabelOverlap: false,
        itemStyle: {
          borderRadius: 4,
          borderColor: topic.value.borderColor,
          borderWidth: 2
        },
        label: {
          show: false,
          position: 'outside', // 标签显示在外部
          formatter: params => formatAnalysisPercent(params.percent),  // 显示名称和占比
          color: '#333',
          fontSize: 14  // 设置字体大小
        },
        emphasis: {
          label: {
            show: false,
            fontSize: 40,
            fontWeight: 'bold'
          }
        },
        labelLine: {
          show: true
        },
        color: ['#6366F1', '#14B8A6', '#F59E0B', '#EC4899', '#8B5CF6', '#06B6D4'] // 主题一致性配色（紫/靛/青系）
      }
    ]
  }
  senderPie.setOption(option)
}

function createIncreaseLine() {
  const dom = document.querySelector(".increase-line");
  if (!dom) return;

  if (increaseLine) {
    increaseLine.dispose()
  }

  increaseLine = echarts.init(dom)

  let option = {
    tooltip: {
      trigger: 'axis', // 设置触发方式为 'axis'，在坐标轴上显示信息
      axisPointer: {
        type: 'cross', // 指示器的类型为交叉型，适用于折线图等
        crossStyle: {
          color: topic.value.crossColor// 设置指示器线的颜色
        },
        lineStyle: {
          color: topic.value.crossColor         // ← 竖线颜色
        },
        axis: 'x',
      },
      formatter: function (params) {
        let result = ''
        params.forEach(item => {
          result = `${item.marker} ${t('growthTotalUsers')} ${formatAnalysisInteger(item.value)}`;
        });
        return result;
      },
      backgroundColor: topic.value.background,  // 设置背景颜色
      borderColor: topic.value.splitLineColor,      // 设置边框颜色
      borderWidth: 1,           // 设置边框宽度
      padding: 10,              // 设置内边距
      textStyle: {
        color: topic.value.color,          // 设置文字颜色
      }
    },
    grid: {
      top: '8%',
      right: '20',
      left: '35',
      bottom: '35'
    },
    xAxis: {
      type: 'category',
      data: userLineData.xdata.map(formatAnalysisDate),
      axisTick: {
        show: false,
        alignWithLabel: false,  // 刻度线与标签对齐,
        lineStyle: {
          color: topic.value.axisColor,
        }
      },
      axisPointer: {
        label: {
          show: false
        }
      },
      axisLine: {
        lineStyle: {
          color: topic.value.axisColor,
          width: 1,
          type: 'solid'
        }
      },
      axisLabel: {
        formatter: function (value, index) {
          if (index === 0) {
            return '      ' + value;
          }
          if (index === userLineData.xdata.length - 1) {
            return value + '   '
          }
          return value;
        },

      },
      boundaryGap: false,
    },
    yAxis: {
      type: 'value',
      axisLabel: {
        margin: 5, // 增加y轴刻度数字与网格线之间的间距
        formatter: formatAnalysisInteger,
      },
      boundaryGap: [0, 0.1],
      max: (params) => {
        if (params.max < 8) {
          return 10
        }
      },
      axisLine: {
        show: true,
        lineStyle: {
          color: topic.value.axisColor,
          width: 1,
        }
      },
      axisPointer: {
        label: {
          show: true,
          formatter: (e) => {
            return formatAnalysisInteger(e.value)
          }
        }
      },
      splitLine: {
        show: true, // 显示网格线
        lineStyle: {
          type: 'dashed', // 设置网格线为虚线
          color: topic.value.scaleLineColor   // 设置虚线的颜色
        }
      }
    },
    series: [
      {

        data: userLineData.sdata,
        type: 'line',
        smooth: 0.1,
        symbol: 'none',
        lineStyle: {
          color: '#6366F1',
          width: 2.5
        },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            {
              offset: 0,
              color: 'rgba(99, 102, 241, 0.3)'
            },
            {
              offset: 1,
              color: 'rgba(99, 102, 241, 0.03)'
            }
          ])
        },
        color: ['#1D84FF'],
      }
    ]
  };
  increaseLine.setOption(option);

  let max = increaseLine.getModel().getComponent('yAxis', 0).axis.scale.getExtent()[1];

  let left = 35

  if (max > 99) left = 42
  if (max > 999) left = 51
  if (max > 9999) left = 58
  if (max > 99999) left = 66

  increaseLine.setOption({
    grid: {
      left: left
    }
  });
}

function createEmailColumnChart() {
  const dom = document.querySelector(".email-column");
  if (!dom) return;

  if (emailColumn) {
    emailColumn.dispose()
  }

  emailColumn = echarts.init(dom);

  const option = {
    tooltip: {
      textStyle: {
        color: topic.value.color
      },
      backgroundColor: topic.value.background,
      formatter: function (params) {
        params.marker
        return `${params.marker} ${params.seriesName}: ${formatAnalysisInteger(params.value)}`
      }
    },
    legend: {
      data: [t('emailReceived'), t('emailSent'), t('intercept')],
      top: '0',
      textStyle: {
        color: topic.value.color,  // 图例文字颜色
      }
    },
    grid: {
      left: '18',
      right: '18',
      bottom: '15',
      top: '50',
      containLabel: true
    },
    xAxis: {
      type: 'category',
      data: emailColumnData.daysData.map(formatAnalysisDate),
      axisTick: {
        show: false,
      },
      axisLine: {
        show: true,
        lineStyle: {
          color: topic.value.axisColor,
          width: 1,
        }
      },
    },
    yAxis: {
      max: (params) => {
        if (params.max < 8) {
          return 10
        }
      },
      splitLine: {
        show: true,
        lineStyle: {
          color: topic.value.splitLineColor,  // ← 横线颜色
          type: 'solid',    // dashed=虚线，solid=实线
          width: 1
        }
      },
      axisLine: {
        show: true,
        lineStyle: {
          color: topic.value.axisColor,
          width: 0,
        }
      },
      type: 'value',
      axisLabel: {formatter: formatAnalysisInteger},
      boundaryGap: [0, 0.1],
    },
    series: [
      {
        name: t('emailReceived'),
        type: 'bar',
        stack: 'total', // 堆叠组标识（必须相同）
        barWidth: '60%',
        barMaxWidth: 30,
        emphasis: {
          itemStyle: {
            shadowBlur: 10,
            shadowColor: 'rgba(0,0,0,0.3)',
          }
        },
        data: emailColumnData.receiveData,
        itemStyle: {
          color: '#6366F1',
        }
      },
      {
        name: t('emailSent'),
        type: 'bar',
        stack: 'total', // 堆叠组标识（必须相同）
        emphasis: {
          itemStyle: {
            shadowBlur: 10,
            shadowColor: 'rgba(0,0,0,0.3)'
          }
        },
        data: emailColumnData.sendData,
        itemStyle: {
          color: '#14B8A6',
        }
      },
      {
        name: t('intercept'),
        type: 'bar',
        stack: 'total', // 堆叠组标识（必须相同）
        emphasis: {
          itemStyle: {
            shadowBlur: 10,
            shadowColor: 'rgba(0,0,0,0.3)'
          }
        },
        data: emailColumnData.interceptData,
        itemStyle: {
          color: '#EF4444',
        }
      }
    ]
  };

  emailColumn.setOption(option);
}

function createSendGauge() {
  const dom = document.querySelector(".send-count");
  if (!dom) return;

  if (sendGauge) {
    sendGauge.dispose()
  }
  sendGauge = echarts.init(dom);
  let option = {
    tooltip: {
      textStyle: {
        color: topic.value.color
      },
      backgroundColor: topic.value.background
    },
    series: [{
      name: t('sentToday'),
      type: 'gauge',
      max: 100,
      // 进度条颜色（新增）
      progress: {
        show: true,
        roundCap: true,
        itemStyle: {
          color: '#3CB2FF'
        }
      },
      // 指针颜色（新增）
      pointer: {
        itemStyle: {
          color: '#3CB2FF'
        }
      },
      axisLabel: {
        color: topic.value.gaugeSplitLine,
      },
      // 轴线背景色（新增）
      axisLine: {
        roundCap: true,
        lineStyle: {
          color: [[1, topic.value.containerBackground]]
        }
      },
      splitLine: {
        lineStyle: {
          color: topic.value.gaugeSplitLine, // 大刻度线颜色
        }
      },
      // 刻度颜色（新增）
      axisTick: {
        lineStyle: {
          color: topic.value.axisColor
        }
      },
      // 中心文字颜色（新增）
      detail: {
        valueAnimation: true,
        formatter: formatAnalysisInteger,
        color: topic.value.color // 黑色文字
      },
      data: [{
        value: daySendTotal,
        name: t('total'),
        // 名称标签颜色（新增）
        title: {
          color: topic.value.color  // 灰色标签
        }
      }]
    }],
    color: ['#3CB2FF']
  };
  sendGauge.setOption(option);
}

function createAiUsageLine() {
  const dom = document.querySelector(".ai-usage-line");
  if (!dom) return;
  if (aiUsageLine) {
    aiUsageLine.dispose();
  }
  aiUsageLine = echarts.init(dom);

  const option = {
    tooltip: {
      trigger: 'axis',
      axisPointer: {
        type: 'cross',
        crossStyle: {
          color: topic.value.crossColor
        },
        lineStyle: {
          color: topic.value.crossColor
        }
      },
      backgroundColor: topic.value.background,
      borderColor: topic.value.splitLineColor,
      borderWidth: 1,
      padding: 10,
      textStyle: {
        color: topic.value.color
      },
      formatter: function (params) {
        let title = params[0] ? params[0].name : '';
        let str = `<div style="font-weight:600;margin-bottom:4px;">${title}</div>`;
        params.forEach(item => {
          const unit = item.seriesIndex === 1 ? '' : t('aiCallsUnit');
          str += `${item.marker} ${item.seriesName}: <b>${formatAnalysisInteger(item.value)}</b>${unit}<br/>`;
        });
        return str;
      }
    },
    legend: {
      data: [t('aiCallCount'), t('tokenConsumption')],
      textStyle: {
        color: topic.value.color
      },
      top: '5',
      right: '25'
    },
    grid: {
      top: '50',
      right: '50',
      left: '45',
      bottom: '35',
      containLabel: true
    },
    xAxis: {
      type: 'category',
      data: aiLineData.xdata.map(formatAnalysisDate),
      boundaryGap: false,
      axisTick: { show: false },
      axisLine: {
        lineStyle: {
          color: topic.value.axisColor,
          width: 1
        }
      },
      axisLabel: {
        color: topic.value.color
      }
    },
    yAxis: [
      {
        type: 'value',
        name: t('callUnit'),
        nameTextStyle: {
          color: topic.value.color,
          fontSize: 12
        },
        minInterval: 1,
        splitLine: {
          show: true,
          lineStyle: {
            color: topic.value.splitLineColor,
            type: 'solid'
          }
        },
        axisLine: {
          show: true,
          lineStyle: {
            color: topic.value.axisColor
          }
        },
        axisLabel: {
          color: topic.value.color
        }
      },
      {
        type: 'value',
        name: t('tokenConsumption'),
        nameTextStyle: {
          color: topic.value.color,
          fontSize: 12
        },
        minInterval: 1,
        splitLine: { show: false },
        axisLine: {
          show: true,
          lineStyle: {
            color: topic.value.axisColor
          }
        },
        axisLabel: {
          color: topic.value.color,
          formatter: (v) => formatAnalysisCompact(v)
        }
      }
    ],
    series: [
      {
        name: t('aiCallCount'),
        type: 'line',
        smooth: true,
        data: aiLineData.calls,
        yAxisIndex: 0,
        itemStyle: {
          color: '#6366f1'
        },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: 'rgba(99, 102, 241, 0.35)' },
            { offset: 1, color: 'rgba(99, 102, 241, 0.02)' }
          ])
        }
      },
      {
        name: t('tokenConsumption'),
        type: 'line',
        smooth: true,
        data: aiLineData.tokens,
        yAxisIndex: 1,
        itemStyle: {
          color: '#10b981'
        },
        lineStyle: {
          width: 2,
          type: 'solid'
        },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: 'rgba(16, 185, 129, 0.25)' },
            { offset: 1, color: 'rgba(16, 185, 129, 0.01)' }
          ])
        }
      }
    ]
  };

  aiUsageLine.setOption(option);
}

function createAiModelPie() {
  const dom = document.querySelector(".ai-model-pie");
  if (!dom) return;
  if (aiModelPie) {
    aiModelPie.dispose();
  }
  aiModelPie = echarts.init(dom);

  const hasData = aiModelData.value && aiModelData.value.length > 0 && aiModelData.value.some(d => d.value > 0);
  const pieData = hasData
    ? aiModelData.value
    : [{ name: t('noAiCallRecords'), value: 0 }];

  const option = {
    tooltip: {
      trigger: 'item',
      backgroundColor: topic.value.background,
      textStyle: {
        color: topic.value.color
      },
      borderColor: topic.value.splitLineColor,
      borderWidth: 1,
      formatter: params => {
        if (!hasData) return t('noAiCallRecords');
        return `${params.marker} ${params.name}: ${formatAnalysisInteger(params.value)} ${t('aiCallsUnit')} (${formatAnalysisPercent(params.percent)})`;
      }
    },
    legend: {
      type: 'scroll',
      orient: 'vertical',
      left: '15',
      top: 'center',
      textStyle: {
        color: topic.value.color
      },
      formatter: function (name) {
        return truncateTextByWidth(name, 120);
      }
    },
    series: [
      {
        name: t('modelRatio'),
        type: 'pie',
        radius: ['45%', '70%'],
        center: ['65%', '50%'],
        avoidLabelOverlap: false,
        itemStyle: {
          borderRadius: 8,
          borderColor: topic.value.background,
          borderWidth: 2
        },
        label: {
          show: false,
          position: 'center'
        },
        emphasis: {
          label: {
            show: hasData,
            fontSize: 14,
            fontWeight: 'bold',
            color: topic.value.color,
            formatter: '{b}\n{d}%'
          }
        },
        data: pieData,
        color: hasData
          ? ['#6366F1', '#3CB2FF', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6', '#14B8A6']
          : [uiStore.dark ? '#374151' : '#E5E7EB']
      }
    ]
  };

  aiModelPie.setOption(option);
}

</script>
<style>
.percentage-value {
  display: block;
  margin-top: 10px;
  font-size: 28px;
}

.percentage-label {
  display: block;
  margin-top: 10px;
  font-size: 12px;
}
</style>
<style scoped lang="scss">
.analysis-loading {
  height: 100%;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.analysis {
  height: 100%;
  padding: 20px 20px 30px;
  gap: 20px;
  background: var(--extra-light-fill);
  display: grid;
  grid-auto-rows: min-content;
  @media (max-width: 1024px) {
    padding: 15px 15px 30px;
    gap: 15px
  }

  .title {
    flex-wrap: wrap;
    gap: 8px;
    overflow-wrap: anywhere;
    margin-top: 10px;
    margin-left: 15px;
    font-size: 18px;
    font-weight: 500;
  }

  .transport-checks {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 24px;
    padding: 16px 20px;
    border: 1px solid var(--el-border-color);
    border-radius: 8px;
    background: var(--el-bg-color);
    overflow-wrap: anywhere;
  }

  .number {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr 1fr;
    gap: 20px;
    @media (max-width: 1366px) {
      grid-template-columns: 1fr 1fr;
      gap: 15px;
    }
    @media (max-width: 767px) {
      grid-template-columns: 1fr;
    }

    .number-item {
      background: var(--el-bg-color);
      border-radius: 8px;
      border: 1px solid var(--el-border-color);
      padding: 21px 20px;

      .top {
        display: grid;
        justify-content: space-between;
        align-content: center;
        grid-template-columns: auto auto;

        .left {
          display: grid;
          gap: 5px;
          grid-auto-rows: min-content;

          > div:first-child {
            font-size: 15px;
          }

          > div:last-child {
            font-size: 13px;
          }

          :deep(.el-statistic__number) {
            font-size: 26px;
          }
        }

        .right {
          display: grid;
          align-items: center;

          .count-icon {
            top: 3px;
            position: relative;
            display: grid;
            align-items: center;
            padding: 14px;
            border-radius: 8px;
            background: var(--el-color-primary-light-9);
            color: var(--el-color-primary);
          }
        }

      }

      .delete-ratio {
        width: 100%;
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(130px, 100%), 1fr));
        justify-content: start;
        gap: 20px;
        padding-top: 5px;
        font-size: 14px;

        .normal {
          width: fit-content;
          color: var(--el-color-success);
          font-weight: bold;;
          margin-left: 3px;
        }

        .deleted {
          width: fit-content;
          color: var(--el-color-danger);
          font-weight: bold;;
          margin-left: 3px;
        }
      }

    }
  }

  .picture {
    display: grid;
    grid-template-columns: 500px 1fr;
    gap: 20px;
    @media (max-width: 1200px) {
      grid-template-columns: 1fr;
    }
    @media (max-width: 1024px) {
      gap: 15px;
    }

    .picture-item {
      min-width: 0;
      background: var(--el-bg-color);
      border-radius: 8px;
      border: 1px solid var(--el-border-color);

      .source-button {
        padding-right: 15px;
        display: flex;
        align-items: start;

        :deep(.el-radio-button__inner) {
          padding: 6px 10px;
        }
      }

      .sender-pie {
        height: 350px;
        @media (max-width: 767px) {
          height: 200px;
        }
      }

      .increase-line {
        height: 350px;
        @media (max-width: 767px) {
          height: 280px;
        }
      }
    }
  }

  .picture-cs {
    display: grid;
    grid-template-columns: 1fr 500px;
    gap: 20px;
    @media (max-width: 1200px) {
      grid-template-columns: 1fr;
      gap: 15px;
    }

    .picture-cs-item {
      min-width: 0;
      background: var(--el-bg-color);
      border-radius: 8px;
      border: 1px solid var(--el-border-color);

      .send-count {
        height: 350px;
        @media (max-width: 767px) {
          height: 320px;
        }
      }

      .email-column {
        height: 350px;
        @media (max-width: 767px) {
          height: 250px;
        }
      }

      .ai-usage-line {
        height: 350px;
        @media (max-width: 767px) {
          height: 280px;
        }
      }

      .ai-model-pie {
        height: 350px;
        @media (max-width: 767px) {
          height: 280px;
        }
      }
    }
  }

  .ai-stat-badge {
    font-size: 12px;
    font-weight: 500;
    color: var(--el-color-primary);
    background: var(--el-color-primary-light-9);
    padding: 2px 10px;
    border-radius: 12px;
    margin-right: 15px;
  }
}

</style>




















