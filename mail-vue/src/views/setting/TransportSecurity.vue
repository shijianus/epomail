<template>
  <div v-if="available" class="container transport-security">
    <details ref="panel" @toggle="onToggle">
      <summary>{{ $t('transportTitle') }}</summary>
      <p>{{ $t('transportScope') }}</p>
      <div role="status" aria-live="polite" aria-atomic="true" :aria-busy="pending">
        <strong v-if="pending">{{ $t('loading') }}</strong>
        <strong v-else-if="observation?.state === 'hybrid'" class="hybrid">{{ $t('transportHybrid') }}</strong>
        <strong v-else-if="observation?.state === 'classical'">{{ $t('transportClassical') }}</strong>
        <strong v-else>{{ $t('transportUnknown') }}</strong>
        <dl v-if="observation">
          <template v-if="observation.group">
            <dt>{{ $t('transportGroup') }}</dt>
            <dd>{{ observation.tlsVersion }} · {{ observation.group }}</dd>
          </template>
          <dt>{{ $t('transportObserved') }}</dt>
          <dd><time :datetime="observation.observedAt">{{ observedTime }}</time></dd>
        </dl>
      </div>
      <el-button plain :aria-disabled="pending" @click="!pending && refresh()">{{ $t('refresh') }}</el-button>
    </details>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { getTransportSecurity } from '@/request/my.js'
import { formatUiDateTime } from '@/utils/ui-locale.js'

const { locale } = useI18n()
const panel = ref(null)
const available = ref(true)
const pending = ref(false)
const observation = ref(null)
const observedTime = computed(() => formatUiDateTime(observation.value?.observedAt, locale.value, {
  second: '2-digit', timeZoneName: 'short'
}))
let request
let suspended = false

function clear() {
  request?.abort()
  request = undefined
  pending.value = false
  observation.value = null
}

async function refresh() {
  clear()
  if (suspended || !panel.value?.open || navigator.onLine === false) return
  request = new AbortController()
  const { signal } = request
  pending.value = true
  try {
    const data = await getTransportSecurity(signal)
    if (signal.aborted || data?.scope !== 'client_edge' || typeof data.observedAt !== 'string') return
    const instant = Date.parse(data.observedAt)
    if (!Number.isFinite(instant) || new Date(instant).toISOString() !== data.observedAt) return
    // Reject inconsistent responses rather than presenting an unverified success.
    if (data.state === 'hybrid' && data.tlsVersion === 'TLS 1.3' && data.group === 'X25519MLKEM768' ||
        data.state === 'classical' && ['TLS 1.2', 'TLS 1.3'].includes(data.tlsVersion) && ['X25519', 'P-256'].includes(data.group) ||
        data.state === 'unknown' && data.group === null) {
      observation.value = data
    }
  } catch (error) {
    if (!signal.aborted && error.response?.data?.errorCode === 'TRANSPORT_DISABLED') {
      available.value = false
      stopListening()
    }
  } finally {
    if (!signal.aborted) pending.value = false
  }
}

// Restoring a page from the back/forward cache does not remount Vue.
function onPageHide() {
  suspended = true
  clear()
}

function onPageShow(event) {
  suspended = false
  if (event.persisted) refresh()
}

function stopListening() {
  clear()
  suspended = false
  window.removeEventListener('pagehide', onPageHide)
  window.removeEventListener('pageshow', onPageShow)
  window.removeEventListener('offline', clear)
  window.removeEventListener('online', refresh)
  navigator.connection?.removeEventListener('change', refresh)
}

function onToggle() {
  if (!panel.value?.open) return stopListening()
  window.addEventListener('pagehide', onPageHide)
  window.addEventListener('pageshow', onPageShow)
  window.addEventListener('offline', clear)
  window.addEventListener('online', refresh)
  navigator.connection?.addEventListener('change', refresh)
  refresh()
}

onBeforeUnmount(stopListening)
</script>

<style scoped>
.transport-security {
  min-width: 0;
  overflow-wrap: anywhere;
  line-height: 1.6;
  color: var(--text-primary);
}
summary {
  cursor: pointer;
  font-size: 16px;
  font-weight: 600;
}
p, dt {
  color: var(--text-secondary);
}
.hybrid {
  color: var(--el-color-success-dark-2);
}
dl {
  display: flex;
  gap: 6px 16px;
  flex-wrap: wrap;
  margin: 10px 0 0;
}
dd {
  margin: 0;
}
button {
  margin-top: 16px;
}
@media (max-width: 767px) {
  dl { display: block; }
  dt { margin-top: 8px; }
}
</style>
