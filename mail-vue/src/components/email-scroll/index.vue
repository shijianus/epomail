<template>
  <div class="email-container">
    <div class="header-actions">
      <el-checkbox
          :model-value="checkAll"
          :indeterminate="isIndeterminate"
          :disabled="!emailList.length || !canSelect"
          :aria-label="$t('selectMail')"
          @change="toggleAll"
      >
      </el-checkbox>
      <div class="header-left" :style="'padding-left:' + actionLeft">

        <slot name="first"></slot>
        <Icon class="icon reload" icon="ion:reload" width="18" height="18" @click="refresh"/>
        <Icon v-if="canSelect && selectedIds.length && canDelete" class="icon delete" icon="uiw:delete" width="16" height="16"
              data-testid="mail-batch-delete" role="button" tabindex="0" :title="batchDeleteLabel" :aria-label="batchDeleteLabel"
              @click="handleDelete" @keydown.enter="handleDelete"/>
        <Icon v-if="canSelect && selectedIds.length && batchKind === 'purge'" class="icon" icon="ic:outline-restore" width="20" height="20"
              data-testid="mail-batch-restore" role="button" tabindex="0" :title="batchRestoreLabel" :aria-label="batchRestoreLabel"
              @click="handleBatchRestore" @keydown.enter="handleBatchRestore"/>
        <Icon v-perm="'email:delete'" class="icon delete" icon="fluent:mail-read-20-regular" width="21" height="21"
              v-if="canSelect && selectedIds.length > 0 && showUnread"
              @click="handleRead"/>
      </div>

      <div class="header-right">
        <span class="email-count" data-testid="mail-list-total" v-if="canSelect && loadError === null">{{ $t('emailCount', { total }) }}</span>
        <Icon v-if="showAccountIcon" class="more-icon icon" width="16" height="16" icon="akar-icons:dot-grid-fill"
              @click="changeAccountShow"/>
      </div>
    </div>

    <div ref="scroll" class="scroll">
      <div v-if="loadError !== null" class="load-error" role="alert">
        {{ t('mailListLoadFailed') }}
        <el-button size="small" @click="getEmailList(loadError)">{{ t('mailListLoadRetry') }}</el-button>
      </div>
      <UseVirtualList ref="scrollbarRef"
                        @scroll="onScroll"
                        :list="list"
                        :options="{ itemHeight: itemHeight, overscan: 15 }"
                        class="virtual"
                        style="height: 100%"
                        v-if="!loading && emailList.length > 0"
                        :key="keyCount"
        >
          <template #default="{ data: item, index }" >
            <div :class="['email-row', props.type, 'density-' + (uiStore.density || 'default'), { 'is-selected': (emailStore.contentData.email?.hash && emailStore.contentData.email?.hash === item.hash) || emailStore.contentData.email?.emailId === item.emailId }]"
                 :data-email-id="item.emailId"
                 :data-checked="rowChecked(item)"
                 @click="jumpDetails(item)"
                 v-if="!item.expand"
                 :key="rowId(item)"
                 @contextmenu="handleContextmenu($event, item)"
                 :style="item.rightChecked ? 'background: var(--email-hover-background)' : ''"
            >
              <div class="unread-bar" v-if="item.unread === EmailUnreadEnum.UNREAD && showUnread"></div>
              <el-checkbox :class=" props.type === 'all-email' ? 'all-email-checkbox' : 'checkbox'"
                           :model-value="rowChecked(item)" :indeterminate="rowMixed(item)" :disabled="!canSelect"
                           @change="toggleRow(item, $event)" :aria-label="$t('selectMail')" @click.stop></el-checkbox>
              <div @click.stop="starChange(item)" class="pc-star" v-if="showStar" :title="item.isStar ? $t('starred') : $t('star')">
                <Icon v-if="item.isStar" icon="fluent-color:star-16" width="18" height="18"/>
                <Icon v-else icon="solar:star-line-duotone" width="18" height="18"/>
              </div>
              <div v-if="!showStar" class="no-star-spacer"></div>

              <!-- Single Line Content Row -->
              <div class="email-row-content">
                <!-- 1. Sender Area (Preset width, strictly 1 line) -->
                <div class="email-sender-area" :class="{ 'is-unread': item.unread === EmailUnreadEnum.UNREAD && showUnread }">
                  <div class="email-status" v-if="showStatus">
                    <el-tooltip effect="dark" :content="item.statusIcon.content">
                      <Icon :icon="item.statusIcon.icon" :style="`color: ${item.statusIcon.color}`" width="18" height="18"/>
                    </el-tooltip>
                    <div class="del-status" v-if="item.isDel">
                      <el-tooltip effect="dark" :content="item.isDelContent">
                        <Icon class="icon" icon="mdi:email-remove" width="18" height="18"/>
                      </el-tooltip>
                    </div>
                  </div>
                  <div class="sender-name-group">
                    <span class="sender-name" :class="{ 'sender-name-bold': item.unread === EmailUnreadEnum.UNREAD }">
                      <slot name="name" :item="item">
                        <span v-html="highlightMatch(item.name || '')"></span>
                      </slot>
                    </span>
                    <!-- 会话聚合数量标记（紧随发件人后面：来源人名称  数字，如 "EpoCanvas 官方团队  4"） -->
                    <span 
                      v-if="item.threadCount && item.threadCount > 1" 
                      class="thread-count-badge"
                      :title="$t('threadCountTooltip', { count: item.threadCount })"
                    >
                      {{ item.threadCount }}
                    </span>
                    <span v-if="item.isOfficial === 1" class="official-verified-badge" :title="$t('officialVerified')">
                      <Icon icon="ri:verified-badge-fill" width="15" height="15" style="color: #0284c7; vertical-align: middle; margin-left: 3px;" />
                    </span>
                  </div>
                </div>

                <!-- 2. Subject & Snippet Area (Flex 1, strictly 1 line, "Subject - Content") -->
                <div class="email-main-area">
                  <span v-if="item.code" class="code-tag" @click.stop="copyCode(item.code)">[{{ t('codeLabel') }}{{ item.code }}]</span>
                  
                  <!-- 拦截腔调：专属警示徽标 -->
                  <el-tag 
                    size="small" 
                    type="danger" 
                    effect="dark" 
                    class="spam-intercept-tag" 
                    v-if="item.isSpam === 1 || (item.labels && (item.labels.includes('推销') || item.labels.includes('推銷') || item.labels.includes('Promotions') || item.labels.includes('垃圾') || item.labels.includes('Spam')))" 
                    style="margin-right: 6px; font-weight: 700; border-radius: 4px; box-shadow: 0 2px 4px rgba(245, 108, 108, 0.2);"
                  >
                    <Icon icon="mdi:shield-alert" width="12" style="margin-right: 2px;" /> {{ $t('interceptBadge') }}
                  </el-tag>

                  <el-tag
                    size="small"
                    :type="getSnoozeStatus(item)?.type"
                    effect="dark"
                    v-if="props.type === 'snoozed' && getSnoozeStatus(item)"
                    style="margin-right: 6px; font-weight: 700; border-radius: 4px;"
                  >
                    <Icon icon="ic:outline-access-time" width="12" style="margin-right: 2px;" />
                    {{ getSnoozeStatus(item)?.text }}
                  </el-tag>

                  <el-tag size="small" type="info" class="folder-tag" v-if="emailStore.searchParsed.isGlobal" style="margin-right: 5px; height: 18px; padding: 0 4px; line-height: 16px; display: inline-flex; align-items: center; vertical-align: middle;">{{ getFolderTag(item) }}</el-tag>

                  <div class="subject-and-snippet">
                    <span class="email-subject-text" :class="{ 'is-unread': item.unread === EmailUnreadEnum.UNREAD && showUnread }">
                      <slot name="subject" :email="item">
                        <span v-html="highlightMatch(item.subject || '\u200B')"></span>
                      </slot>
                    </span>
                    <span class="email-snippet-text" v-if="item.formatText && item.formatText.trim()">&nbsp;-&nbsp;<span v-html="highlightMatch(displaySnippet(item.formatText))"></span></span>
                  </div>

                  <div class="user-info" v-if="showUserInfo">
                    <div class="user">
                      <span>
                        <Icon icon="mynaui:user" width="16" height="16"/>
                      </span>
                      <span>{{ item.userEmail }}</span>
                    </div>
                    <div class="account">
                      <span>
                        <Icon icon="mdi-light:email" width="16" height="16"/>
                      </span>
                      <span>{{ item.type === 0 ? item.toEmail : item.sendEmail }}</span>
                    </div>
                  </div>
                </div>

                <!-- 3. Right Area (Date/Time & Quick Actions) -->
                <div class="email-right" :style="showUserInfo ? 'align-self: start;':''">
                  <span class="email-time" :class="{ 'is-unread': item.unread === EmailUnreadEnum.UNREAD && showUnread }">{{ item.formatCreateTime }}</span>
                  <div class="quick-actions">
                    <el-tooltip :content="$t('snooze')" placement="top" v-if="['email'].includes(props.type)">
                      <Icon icon="ic:outline-access-time" width="18" height="18" class="quick-icon" @click.stop="handleSnooze(item.emailId)" />
                    </el-tooltip>
                    <el-tooltip :content="rowDeleteLabel(item)" placement="top" v-if="canDelete && canSelect">
                      <Icon icon="uiw:delete" width="16" height="16" class="quick-icon" :aria-label="rowDeleteLabel(item)"
                            :data-testid="rowKind(item) === 'purge' ? 'mail-row-permanent' : 'mail-row-delete'" @click.stop="rightDelete(item)" />
                    </el-tooltip>
                    <el-tooltip :content="mailActionLabel(t, 'spamPurge', 'single')" placement="top" v-if="canDelete && canSelect && props.type === 'spam' && item.isSpam && !item.isDel">
                      <Icon icon="fluent:delete-dismiss-20-regular" width="18" height="18" class="quick-icon" data-testid="mail-row-permanent" @click.stop="rightDelete(item, 'spamPurge')" />
                    </el-tooltip>
                    <el-tooltip :content="mailActionLabel(t, 'restore', 'single')" placement="top" v-if="canSelect && canRestore(item)">
                      <Icon icon="ic:outline-restore" width="18" height="18" class="quick-icon" data-testid="mail-row-restore" @click.stop="handleRestore(item)" />
                    </el-tooltip>
                    <el-tooltip :content="$t('markRead')" placement="top" v-if="item.unread === EmailUnreadEnum.UNREAD && showUnread">
                      <Icon icon="fluent:mail-read-20-regular" width="18" height="18" class="quick-icon" @click.stop="emailRead(item.emailId)" />
                    </el-tooltip>
                  </div>
                </div>
              </div>
            </div>
            <skeletonBlock v-else-if="item.expand === 'loading'"
                           :rows="1"
                           :showStar="showStar"
                           :accountShow="accountShow"
                           :showStatus="showStatus"
                           :showUserInfo="showUserInfo"
                           :type="type"/>
            <div class="search-separator" v-else-if="item.expand === 'separator'">
              <span>{{ item.title }}</span>
            </div>
            <div class="noLoading" v-else-if="item.expand === 'noMoreData'" style="height: 10px;">
            </div>
          </template>
        </UseVirtualList>
      <skeletonBlock v-if="firstLoad && showFirstLoading"
                       :rows="20"
                       :showStar="showStar"
                       :accountShow="accountShow"
                       :showStatus="showStatus"
                       :showUserInfo="showUserInfo"
                       :type="type"/>
      <skeletonBlock v-if="loading"
                       :rows="skeletonRows"
                       :showStar="showStar"
                       :accountShow="accountShow"
                       :showStatus="showStatus"
                       :showUserInfo="showUserInfo"
                       :type="type"/>
      <div class="empty" v-if="loadError === null && noLoading && emailList.length === 0 && !loading">
        <el-empty :image-size="isMobile ? 120 : null" :description="$t('noMoreData')"/>
      </div>
    </div>
    <el-dropdown
        ref="dropdownRef"
        @visible-change="visibleChange"
        :virtual-ref="triggerRef"
        :show-arrow="false"
        :popper-options="{
      modifiers: [{ name: 'offset', options: { offset: [0, 0] } }],
    }"
        virtual-triggering
        trigger="contextmenu"
        placement="bottom-start"
    >
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item v-if="rightClickEmail.code" @click="copyCode(rightClickEmail.code)" >
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent-color:clipboard-24" width="20" height="20" />
                <span>{{t('copyCode')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="['email'].includes(props.type)" @click="emailRead(rightClickEmail.emailId)" >
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent:mail-read-20-regular" width="20" height="20" />
                <span>{{t('markAsRead')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="['email'].includes(props.type)" @click="handleSnooze(rightClickEmail.emailId)" >
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="ic:outline-access-time" width="20" height="20" />
                <span>{{t('snooze')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="['email'].includes(props.type)" @click="handleSpam(rightClickEmail.emailId)" >
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="ic:outline-report-gmailerrorred" width="20" height="20" />
                <span>{{t('spam')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="['email','star'].includes(props.type)" @click="openReply(rightClickEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="la:reply" width="20" height="20"  />
                <span>{{t('reply')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="['email','send', 'star'].includes(props.type)" @click="openForward(rightClickEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="iconoir:arrow-up-right" width="19" height="19"  />
                <span>{{t('forward')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="['email','send', 'star'].includes(props.type)" @click="starChange(rightClickEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="solar:star-line-duotone" width="19" height="19"/>
                <span>{{t('star')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="props.type === 'all-email'" @click="handleSearch('user', rightClickEmail.userEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="iconoir:search" width="20" height="20" />
                <span>{{t('searchUser')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="props.type === 'all-email' " @click="handleSearch('account', rightClickEmail.toEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="iconoir:search" width="20" height="20" />
                <span>{{t('searchEmail')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="props.type === 'all-email' " @click="handleSearch('name', rightClickEmail.name)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="iconoir:search" width="20" height="20" />
                <span>{{t('searchSender')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="canDelete && canSelect" @click="rightDelete(rightClickEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="uiw:delete" width="16" height="20" style="margin-left: 1px;margin-right: 3px" />
                <span>{{ rowDeleteLabel(rightClickEmail) }}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="canDelete && canSelect && props.type === 'spam' && rightClickEmail.isSpam && !rightClickEmail.isDel" @click="rightDelete(rightClickEmail, 'spamPurge')">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="uiw:delete" width="16" height="20" style="margin-left: 1px;margin-right: 3px" />
                <span>{{ mailActionLabel(t, 'spamPurge', 'single') }}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="canSelect && canRestore(rightClickEmail)" @click="handleRestore(rightClickEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="ic:outline-restore" width="16" height="20" style="margin-left: 1px;margin-right: 3px" />
                <span>{{ mailActionLabel(t, 'restore', 'single') }}</span>
              </div>
            </template>
          </el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>

    <!-- Snooze Dialog -->
    <el-dialog
      v-model="snoozeDialogVisible"
      :title="t('snooze')"
      width="min(400px, calc(100vw - 32px))"
      class="snooze-dialog"
      :append-to-body="true"
    >
      <el-form label-position="top">
        <el-form-item :label="t('snoozeStartTime')">
          <el-date-picker
            v-model="snoozeForm.time"
            type="datetime"
            :placeholder="t('selectTime')"
            style="width: 100%"
            value-format="YYYY-MM-DD HH:mm:ss"
            :disabled-date="disabledSnoozeDate"
          />
        </el-form-item>
        <el-form-item :label="t('snoozeEndTime')">
          <el-date-picker
            v-model="snoozeForm.endTime"
            type="datetime"
            :placeholder="t('selectTime')"
            style="width: 100%"
            value-format="YYYY-MM-DD HH:mm:ss"
            :disabled-date="disabledSnoozeDate"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <span class="dialog-footer">
          <el-button @click="snoozeDialogVisible = false">{{ t('cancel') }}</el-button>
          <el-button type="primary" @click="confirmSnooze" :loading="snoozeLoading">
            {{ t('confirm') }}
          </el-button>
        </span>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import {Icon} from "@iconify/vue";
import skeletonBlock from "@/components/email-scroll/skeleton/index.vue"
import {computed, onActivated, onDeactivated, reactive, ref, watch, nextTick, onMounted, onUnmounted } from "vue";
import {useEmailStore} from "@/store/email.js";
import {useUiStore} from "@/store/ui.js";
import {useSettingStore} from "@/store/setting.js";
import {sleep} from "@/utils/time-utils.js"
import {fromNow} from "@/utils/day.js";
import {useI18n} from "vue-i18n";
import {EmailUnreadEnum} from "@/enums/email-enum.js";
import { UseVirtualList } from '@vueuse/components'
import { useScroll } from '@vueuse/core'
import { emailSpam, emailSnooze } from '@/request/email.js';
import { hasPerm } from '@/perm/perm.js';
import { useMailSelection, newMailRows, removeMailRows } from '@/utils/mail-selection.js';
import { aggregateThreads } from '@/utils/thread-utils.js';
import { deletionKind, mailActionLabel } from '@/utils/mail-actions.js';
import DOMPurify from 'dompurify';

const props = defineProps({
  getEmailList: Function,
  emailDelete: Function,
  emailRead: Function,
  starAdd: Function,
  starCancel: Function,
  cancelSuccess: Function,
  starSuccess: Function,
  actionLeft: {
    type: String,
    default: '0'
  },
  timeSort: {
    type: Number,
    default: 0,
  },
  showStatus: {
    type: Boolean,
    default: false
  },
  showAccountIcon: {
    type: Boolean,
    default: true,
  },
  showUserInfo: {
    type: Boolean,
    default: false
  },
  showStar: {
    type: Boolean,
    default: true
  },
  allowStar: {
    type: Boolean,
    default: true
  },
  type: {
    type: String,
    default: 'email'
  },
  showFirstLoading: {
    type: Boolean,
    default: true
  },
  showUnread: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['jump', 'refresh-before', 'delete-draft', 'right-search'])
const {t} = useI18n()
const settingStore = useSettingStore()
const uiStore = useUiStore();
const emailStore = useEmailStore();
const loading = ref(false);
const loadError = ref(null);
const followLoading = ref(false);
const noLoading = ref(false);
const emailList = reactive([])
const expandList = reactive([])
const total = ref(0);
// The list instance can survive a route switch via KeepAlive. Renew this key
// on refresh/deactivation, even if the next view has the same query and IDs.
const viewKey = ref(Symbol())
let needsRefresh = false
let countedThrough = 0
const query = computed(() => emailStore.searchParsed.keyword)
const loadedQuery = ref(null)
const active = ref(true)
const canSelect = computed(() => active.value && !loading.value && loadedQuery.value === query.value)
const scroll = ref(null)
const firstLoad = ref(true)
let scrollTop = 0
const latestEmail = ref(null)
const scrollbarRef = ref(null)
let reqLock = false
let requestSeq = 0
let isMobile = ref(innerWidth < 1367)
// 与 CSS 两行化断点 @media (max-width: 767px) 严格同源，避免行高契约在 768~1366px 区间错位
let isNarrowRow = ref(innerWidth <= 767)
let skeletonRows = 0
const timePaddingRight = ref('');
const keyCount = ref(0);
const dropdownRef = ref(null);
const dropdownCloseLock = ref(false);
const dropdownShow = ref(false);
const rightClickEmail = ref({});
let searchTimer
let timer = null
const position = ref(
    DOMRect.fromRect({
      x: 0,
      y: 0,
    })
)

const triggerRef = ref({
  getBoundingClientRect() {
    return position.value;
  }
})

const queryParam = reactive({
  size: 50
});

function escapeHtml(text) {
  if (!text) return '';
  return text.toString()
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeRegExp(string) {
  return string.toString().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightMatch(text) {
  const parsed = emailStore.searchParsed;
  if (!parsed.highlight || !parsed.cleanKeyword) return escapeHtml(text || '');
  
  const keyword = parsed.cleanKeyword;
  const regex = new RegExp(`(${escapeRegExp(keyword)})`, 'gi');
  
  const parts = (text || '').split(regex);
  return parts.map((part, i) => {
    if (i % 2 === 1) {
      return `<mark class="search-highlight" style="background-color: yellow; color: black; padding: 0 2px; border-radius: 2px;">${escapeHtml(part)}</mark>`;
    } else {
      return escapeHtml(part);
    }
  }).join('');
}

// 列表行摘要仅保留有限窗口，避免整封邮件正文进入 DOM 与可访问性树；
// 有搜索关键词且关键词位于窗口之外时，平移窗口让关键词命中可见。
const SNIPPET_MAX = 160
function displaySnippet(text) {
  const s = (text || '').trim()
  if (s.length <= SNIPPET_MAX) return s
  const kw = emailStore.searchParsed?.cleanKeyword || ''
  if (kw) {
    const i = s.indexOf(kw)
    if (i > SNIPPET_MAX - 40) {
      const from = Math.max(0, i - 40)
      return '…' + s.slice(from, from + SNIPPET_MAX)
    }
  }
  return s.slice(0, SNIPPET_MAX)
}

defineExpose({
  refreshList,
  deleteEmail,
  addItem,
  handleList,
  emailList,
  firstLoad,
  latestEmail,
  noLoading,
  canSelect,
  viewKey,
  total
})

function bindView() {
  emailStore.emailScroll = { refreshList, emailList, canSelect, viewKey }
}

onActivated(() => {
  active.value = true
  bindView()
  if (needsRefresh || (!firstLoad.value && loadedQuery.value !== query.value)) refreshList()
  requestAnimationFrame(() => {
    const index = scrollTop / itemHeight.value
    scrollbarRef.value?.scrollTo(index);
  })
})

onDeactivated(() => {
  active.value = false
  viewKey.value = Symbol()
  clearTimeout(searchTimer)
  toggleAll(false)
})

const handleResize = () => {
  isMobile.value = innerWidth < 1367
  isNarrowRow.value = innerWidth <= 767
}

const handleWheel = () => {
  if (dropdownShow.value) {
    dropdownRef.value.handleClose();
  }
}

onMounted(() => {
  bindView()
  timer = setInterval(() => {
    emailList.forEach(email => {
      email.formatCreateTime = fromNow(email.createTime);
    })
  }, 1000 * 60);

  window.addEventListener('resize', handleResize)
  window.addEventListener('wheel', handleWheel)
})

onUnmounted(() => {
  active.value = false
  viewKey.value = Symbol()
  clearTimeout(searchTimer)
  clearInterval(timer)
  window.removeEventListener('resize', handleResize)
  window.removeEventListener('wheel', handleWheel)
})

getEmailList()

function onScroll(e) {
  scrollTop = e.target.scrollTop;
}

const { arrivedState } = useScroll(scrollbarRef, {
  offset: { bottom: 1200 }
})



const displayRows = items => aggregateThreads(items, props.type, uiStore.conversationView)

const list = computed(() => {
  // The data source already matched the whole query, including addresses,
  // structured fields and attachment-independent text outside the snippet.
  if (!query.value || props.type === 'draft') return [...displayRows(emailList), ...expandList]

  const currentPartition = [];
  const otherPartition = [];
  
  emailList.forEach(item => {
    let isCurrent = false;
    if (props.type === 'trash') {
      isCurrent = !!item.isDel;
    } else if (props.type === 'spam') {
      isCurrent = !!item.isSpam;
    } else if (props.type === 'send') {
      isCurrent = item.type === 1;
    } else if (props.type === 'snoozed') {
      isCurrent = !!item.snoozedTime;
    } else if (props.type === 'star') {
      isCurrent = !!item.isStar;
    } else if (props.type === 'all-email') {
      isCurrent = true;
    } else {
      isCurrent = !item.isDel && !item.isSpam && (!item.snoozedTime || item.isOfficial === 1) && item.type === 0;
    }
    
    if (isCurrent) {
      currentPartition.push(item);
    } else {
      otherPartition.push(item);
    }
  });

  let finalResult = [];
  if (otherPartition.length > 0) {
    finalResult = [
      ...currentPartition,
      { emailId: 'separator-1', expand: 'separator', title: t('otherFolders') },
      ...otherPartition
    ];
  } else {
    finalResult = [...currentPartition];
  }

  return [...displayRows(finalResult), ...expandList];
})

// 虚拟滚动行高的唯一真源：CSS 通过 v-bind(rowHeightCss) 直接取此值，
// 二者不可能再出现「JS 预留 83px / CSS 实渲 80px」式的逐行漂移。
const itemHeight = computed(() => {
    if (isNarrowRow.value) {
      return props.type === 'all-email' ? 88 : 64;
    }
    if (props.type === 'all-email') return 54;
    if (uiStore.density === 'compact') return 38;
    if (uiStore.density === 'comfortable') return 46;
    return 52;
})

const rowHeightCss = computed(() => itemHeight.value + 'px')

watch(emailList, () => {
  updateHasScrollbar();
})

watch(scrollbarRef, () => {
  updateHasScrollbar();
})

// 强制刷新 (itemHeight 更改后虚拟滚动列表不会自己更新)
watch(itemHeight, () => {
  keyCount.value ++
})

watch(followLoading, (isFollowLoading) => {
  if (isFollowLoading) {
    expandList.push({
      emailId: 0,
      expand: 'loading'
    })
  } else {
    const index = expandList.findIndex(item => item.expand === 'loading')
    if (index >= 0) expandList.splice(index, 1);
  }
});

watch(noLoading, (isNoLoading) => {
  if (isNoLoading) {
    expandList.push({
      emailId: 0,
      expand: 'noMoreData'
    })
  } else {
    const index = expandList.findIndex(item => item.expand === 'noMoreData')
    if (index >= 0) expandList.splice(index, 1);
  }
})


// 监听是否到达底部
watch(() => arrivedState.bottom, (isBottom) => {
  if (isBottom && !loading.value && loadError.value === null) {
    loadData();
  }
});

const { rowId, rowChecked, rowMixed, checkAll, isIndeterminate, selectedIds, selectedMessages, toggleRow, toggleAll, deselect } =
  useMailSelection(list, props.type === 'draft')
const canDelete = computed(() => hasPerm(props.type === 'all-email' ? 'all-email:delete' : 'email:delete'))
const rowKind = item => deletionKind(props.type, item)
const rowDeleteLabel = item => mailActionLabel(t, rowKind(item), 'single')
const batchKind = computed(() => rowKind(selectedMessages.value[0]))
const batchDeleteLabel = computed(() => mailActionLabel(t, batchKind.value, 'selection'))
const batchRestoreLabel = computed(() => mailActionLabel(t, 'restore', 'selection'))
const canRestore = item => rowKind(item) === 'purge' ||
  (props.type === 'spam' && !!item.isSpam) || (props.type === 'snoozed' && !!item.snoozedTime)

watch(query, () => {
  viewKey.value = Symbol()
  toggleAll(false)
  clearTimeout(searchTimer)
  if (!active.value || props.type === 'all-email') return
  searchTimer = setTimeout(refreshList, 350)
})

watch(() => emailStore.mailChange, change => {
  if (!change || props.type === 'draft') return
  if (!active.value) {
    // An older message moved into this folder will not turn up in a poll
    // starting at its highest ID. Refresh it the next time it becomes visible.
    needsRefresh = true
    return
  }
  const removed = change.viewKey === viewKey.value ? deleteEmailFromList(change.ids) : 0
  if (change.recheck || reqLock || query.value || removed !== change.ids.length) {
    reloadList()
  } else if (emailList.length < queryParam.size && !noLoading.value) {
    getEmailList()
  }
})

watch(() => emailStore.deleteIds, () => {
  if (props.type !== 'draft' && emailStore.deleteIds) {
    if (active.value) deleteEmail(emailStore.deleteIds)
    else needsRefresh = true
  }
})

watch(() => emailStore.cancelStarEmailId, () => {
  emailList.forEach(email => {
    if (email.emailId === emailStore.cancelStarEmailId) {
      email.isStar = 0
    }
  })
})

watch(() => emailStore.addStarEmailId, () => {
  emailList.forEach(email => {
    if (email.emailId === emailStore.addStarEmailId) {
      email.isStar = 1
    }
  })
})



function openReply(email) {
  uiStore.writerRef.openReply(email)
}

function openForward(email) {
  uiStore.writerRef.openForward(email)
}

const snoozeDialogVisible = ref(false);
const snoozeLoading = ref(false);
const snoozeForm = reactive({
  emailId: null,
  time: '',
  endTime: ''
});

function disabledSnoozeDate(time) {
  const sixMonthsLater = new Date();
  sixMonthsLater.setMonth(sixMonthsLater.getMonth() + 6);
  return time.getTime() < Date.now() - 8.64e7 || time.getTime() > sixMonthsLater.getTime();
}

function getSnoozeStatus(item) {
  if (!item.snoozedTime) return null;
  const d = new Date();
  const pad = (n) => n.toString().padStart(2, '0');
  const now = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  
  if (item.snoozedEndTime && item.snoozedEndTime <= now) {
    return { text: t('snoozeExpired'), type: 'danger' };
  } else if (item.snoozedTime <= now) {
    return { text: t('snoozeTodo'), type: 'warning' };
  } else {
    return { text: t('snoozeWaiting'), type: 'info' };
  }
}

function handleSnooze(emailId) {
  snoozeForm.emailId = emailId;
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  const end = new Date(tomorrow);
  end.setHours(10, 0, 0, 0);
  
  const pad = (n) => n.toString().padStart(2, '0');
  const formatTime = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  
  snoozeForm.time = formatTime(tomorrow);
  snoozeForm.endTime = formatTime(end);
  snoozeDialogVisible.value = true;
}

function confirmSnooze() {
  if (!snoozeForm.time || !snoozeForm.endTime) {
    ElMessage.error(t('selectTime'));
    return;
  }
  if (new Date(snoozeForm.endTime).getTime() < new Date(snoozeForm.time).getTime()) {
    ElMessage.error(t('endTimeBeforeStartTime'));
    return;
  }

  snoozeLoading.value = true;
  emailSnooze(snoozeForm.emailId, snoozeForm.time, snoozeForm.endTime).then(() => {
    ElMessage.success(t('snoozedSuccess'));
    deleteEmailFromList([snoozeForm.emailId]);
    emailStore.refreshSidebarStats();
    snoozeDialogVisible.value = false;
  }).finally(() => {
    snoozeLoading.value = false;
  });
}

function handleSpam(emailId) {
  emailSpam(emailId, true).then(() => {
    ElMessage.success(t('spamSuccess'));
    deleteEmailFromList([emailId]);
    emailStore.refreshSidebarStats();
  });
}

function handleRestore(item) {
  if (canRestore(item)) return runSingle(item, 'restore')
}

function deleteEmailFromList(ids) {
  deselect(ids)
  const result = removeMailRows(emailList, ids, total.value)
  total.value = result.total
  return result.removed
}

function visibleChange(e) {
  dropdownShow.value = e;
  dropdownCloseLock.value = true;
  setTimeout(() => {
    dropdownCloseLock.value = false;
  },1500)

  if (!e && rightClickEmail.value.rightChecked) {
    rightClickEmail.value.rightChecked = false
  }
}

const handleContextmenu = (event, email) => {

  if (props.type === 'draft') {
    return
  }

  if (rightClickEmail.value.rightChecked) {
    rightClickEmail.value.rightChecked = false
  }

  const { clientX, clientY } = event
  position.value = DOMRect.fromRect({
    x: clientX,
    y: clientY,
  })
  event.preventDefault();
  dropdownRef.value?.handleOpen();

  rightClickEmail.value = email;
  rightClickEmail.value.rightChecked = true
}

function updateHasScrollbar() {
  nextTick(() => {
    const doc = document.querySelector('.virtual');
    if (doc) {
      if (doc.scrollHeight > doc.clientHeight) {
        timePaddingRight.value = '5px';
      } else {
        timePaddingRight.value = '15px'
      }
    }
  })
}

function getSkeletonRows() {
  if (emailList.length > 20) return skeletonRows = 20
  if (emailList.length === 0) return skeletonRows = 1
  skeletonRows = emailList.length
}

const accountShow = computed(() => {
  return uiStore.accountShow && settingStore.settings.manyEmail === 0
})

function htmlToText(email) {
  if (email.content) {

    const tempDiv = document.createElement('div');

    // Never assign raw message HTML to a live DOM node: media/event attributes
    // could trigger before the tag stripper runs. Reduce to text first.
    tempDiv.innerHTML = DOMPurify.sanitize(email.content, {
      ALLOWED_TAGS: [],
      ALLOWED_ATTR: []
    });

    const scriptsAndStyles = tempDiv.querySelectorAll('script, style, title');
    scriptsAndStyles.forEach(el => el.remove());
    let text = tempDiv.textContent || tempDiv.innerText || '';
    text = text.replace(/\s+/g, ' ').trim();
    return cleanSpace(text)
  }

  if (email.text) {
    return cleanSpace(email.text)
  } else {
    return ''
  }

}

function cleanSpace(text) {
  return text
      .replace(/[\u200B-\u200F\uFEFF\u034F\u200B-\u200F\u00A0\u3000\u00AD]/g, '')// 移除零宽空格
      .replace(/\s+/g, ' ')                   // 多空白合并成一个空格
      .trim();
}

function starChange(email) {

  if (!email.isStar) {

    if (!props.allowStar) return;

    email.isStar = 1;
    props.starAdd(email.emailId).then(() => {
      email.isStar = 1;
      props.starSuccess(email)
    }).catch(e => {
      console.error(e)
      email.isStar = 0
    })
  } else {

    email.isStar = 0;
    props.starCancel(email.emailId).then(() => {
      email.isStar = 0;
      props.cancelSuccess?.(email)
    }).catch(e => {
      console.error(e)
      email.isStar = 1;
    })
  }
}

function changeAccountShow() {
  uiStore.accountShow = !uiStore.accountShow;
}

const handleRead = () => {
  if (!canSelect.value || !selectedIds.value.length) return
  const emailIds = selectedIds.value.slice()
  props.emailRead(emailIds).then(() => {
    localRead(emailIds);
    emailStore.refreshSidebarStats();
  });
}

function emailRead(emailId) {
  props.emailRead([emailId]).then(() => {
    emailStore.refreshSidebarStats();
  });
  localRead([emailId]);
}

function localRead(emailIds) {
  deselect(emailIds)
  emailIds.forEach(emailId => {
    const index = emailList.findIndex(email => email.emailId === emailId);
    if (index > -1) {
      emailList[index].unread = EmailUnreadEnum.READ;
    }
  })
}

function runSingle(item, kind) {
  if (!canSelect.value) return
  // The quick action is for the representative only, unlike the checkbox.
  // Re-resolve the displayed row instead of trusting a stale context menu.
  const { emailId, userId, accountId } = item
  return emailStore.runMailAction({
    kind, scope: 'single', fromTrash: rowKind(item) === 'purge',
    current: () => canSelect.value && (kind === 'restore' || canDelete.value),
    getMessages: () => list.value.filter(row => !row.expand && row.emailId === emailId &&
      row.userId === userId && row.accountId === accountId && rowKind(row) === rowKind(item))
  })
}

function rightDelete(item, kind = rowKind(item)) {
  if (!canSelect.value || !canDelete.value) return
  if (props.type === 'draft') {
    emit('delete-draft', [item.draftId])
    return
  }
  return runSingle(item, kind)
}

function handleSearch(type, value) {
  emit('right-search', type, value);
}

async function copyCode(code) {
  try {
    await navigator.clipboard.writeText(code);
    ElMessage({
      message: t('copySuccessMsg'),
      type: 'success',
      plain: true
    })
  } catch (err) {
    console.error(`${t('copyFailMsg')}:`, err);
    ElMessage({
      message: t('copyFailMsg'),
      type: 'error',
      plain: true
    })
  }
}

function getFolderTag(item) {
  if (item.isSpam) return t('spam');
  if (item.isDel) return t('trash');
  if (item.snoozedTime) return t('snoozed');
  if (item.type === 1) return t('sent');
  return t('inbox');
}

function runSelection(kind) {
  if (!canSelect.value || !selectedIds.value.length) return
  return emailStore.runMailAction({
    kind, scope: 'selection', fromTrash: batchKind.value === 'purge',
    getMessages: () => selectedMessages.value,
    current: () => canSelect.value && (kind === 'restore' || canDelete.value)
  })
}

function handleBatchRestore() {
  if (batchKind.value === 'purge') return runSelection('restore')
}

function handleDelete() {
  if (!canDelete.value || !canSelect.value || !selectedIds.value.length) return
  if (props.type !== 'draft') return runSelection(batchKind.value)

  const ids = selectedIds.value.slice()
  const generation = viewKey.value
  return ElMessageBox.confirm(t('delEmailsConfirm'), {
    confirmButtonText: t('confirm'), cancelButtonText: t('cancel'), type: 'warning'
  }).then(() => {
    if (!canSelect.value || generation !== viewKey.value || ids.length !== selectedIds.value.length ||
        ids.some((id, i) => id !== selectedIds.value[i])) return
    emit('delete-draft', ids)
  }, () => {})
}

function deleteEmail(emailIds) {
  const removed = deleteEmailFromList(emailIds)
  if (removed && emailList.length < queryParam.size && !noLoading.value) getEmailList()
}

function addItem(email, incremental = false) {
  if (emailList.some(item => item.emailId === email.emailId)) return false

  const index = props.timeSort ? -1 : emailList.findIndex(item => item.emailId < email.emailId)
  if (index !== -1 || noLoading.value) {
    handleList([email])
    emailList.splice(index === -1 ? emailList.length : index, 0, email)
  }

  if (email.emailId > (latestEmail.value?.emailId ?? 0)) latestEmail.value = email
  // A page total may already include unseen mail newer than our poll cursor.
  // Render those messages when delivered, but don't credit them twice.
  if (!incremental || email.emailId > countedThrough) total.value++
  if (incremental) countedThrough = Math.max(countedThrough, email.emailId)
  return true
}

function jumpDetails(email) {
  if (!canSelect.value) return

  if (dropdownShow.value) {
    dropdownRef.value.handleClose();
    return;
  }

  if (!dropdownCloseLock.value) {
    const sel = window.getSelection();
    if (sel.toString().trim()) {
      return
    }
  }
  emit('jump', email)
}


function getEmailList(refresh = false, allowCatchUp = true) {
  let catchUp = false

  // A refresh may supersede an in-flight page load (for example when the user
  // switches alias or changes the query). Only the newest response is allowed
  // to write the list; older responses are ignored instead of overwriting the
  // new mailbox state.
  if (!refresh && (reqLock || (loadedQuery.value !== null && loadedQuery.value !== query.value))) return;
  if (!refresh && (loading.value || noLoading.value)) return
  const requestedQuery = query.value
  const seq = ++requestSeq;
  viewKey.value = Symbol()
  let emailId = emailList.length > 0 ? emailList.at(-1).emailId : 0;

  reqLock = true
  if (refresh) {
    getSkeletonRows()
    emailId = 0
    loading.value = true
    scrollTop = 0
  }

  if (emailList.length === 0) {
    loading.value = true
  } else {
    followLoading.value = !refresh;
  }
  loadError.value = null
  let start = Date.now();

  return Promise.resolve().then(() => props.getEmailList(emailId, queryParam.size)).then(async data => {
    if (seq !== requestSeq) return;
    let end = Date.now();
    let duration = end - start;
    if (duration < 300 && !emailId) {
        await sleep(300 - duration)
    }
    if (seq !== requestSeq) return;
    firstLoad.value = false

    if (requestedQuery !== query.value) return
    if (refresh) emailList.length = 0
    const list = props.type === 'draft' ? data.list : newMailRows(emailList, data.list)
    loadedQuery.value = requestedQuery
    // A continuation can observe a newer total, but must not advance the
    // delivery cursor. Conversely, ignore totals from before an applied poll.
    const marker = data.latestEmail?.emailId
    if (!emailId) {
      latestEmail.value = data.latestEmail
      countedThrough = marker ?? 0
      total.value = data.total ?? list.length
    } else if (data.total != null && (marker == null || marker >= countedThrough)) {
      total.value = data.total
      countedThrough = marker ?? countedThrough
    }

    handleList(list)
    emailList.push(...list)
    if (refresh) scrollbarRef.value?.scrollTo(0)

    const atEnd = data.complete === true || data.list.length < queryParam.size
    // While ascending pages are still loading a poll only advances its cursor.
    // A stale short page can miss that tail: fetch it once from the last row.
    catchUp = allowCatchUp && props.timeSort && emailId && atEnd && marker < latestEmail.value?.emailId
    noLoading.value = atEnd && !catchUp
    followLoading.value = !noLoading.value
  }).catch(() => {
    if (seq !== requestSeq || requestedQuery !== query.value) return
    firstLoad.value = false
    followLoading.value = false
    if (refresh) {
      emailList.length = 0
      latestEmail.value = null
      total.value = 0
    }
    loadError.value = refresh
  }).finally(() => {
    if (seq !== requestSeq) return;
    loading.value = false
    reqLock = false
    if (catchUp) {
      if (active.value) return getEmailList(false, false)
      needsRefresh = true
    }
  })
}

function handleList(list) {
  list.forEach(email => {
    email.formatText = htmlToText(email)
    email.formatCreateTime = fromNow(email.createTime);
    email.test = t('received')
    const statusIconMap = {
      0: { icon: 'ic:round-mark-email-read', color: '#51C76B', content: t('received') },
      1: { icon: 'bi:send-arrow-up-fill',  color: '#51C76B', content: t('sent') },
      2: { icon: 'bi:send-check-fill',     color: '#51C76B', content: t('delivered') },
      3: { icon: 'bi:send-x-fill',         color: '#F56C6C', content: t('bounced') },
      8: { icon: 'bi:send-x-fill',         color: '#F56C6C', content: t('bounced') },
      4: { icon: 'bi:send-exclamation-fill', color: '#FBBD08', content: t('complained') },
      5: { icon: 'bi:send-arrow-up-fill',  color: '#FBBD08', content: t('delayed') },
      7: { icon: 'ic:round-mark-email-read', color: '#FBBD08', content: t('noRecipient') },
    };

    if (email.isDel) {
      email.isDelContent = t('selectDeleted');
    }
    email.statusIcon = statusIconMap[email.status];
  })
}

function refresh() {
  emit('refresh-before')
  if (props.skeleton) {
    scrollbarRef.value?.setScrollTop(0)
  }
  refreshList()
}

function refreshList() {
  emailStore.refreshSidebarStats()
  return reloadList()
}

function reloadList() {
  needsRefresh = false
  clearTimeout(searchTimer)
  toggleAll(false)
  return getEmailList(true)
}

function loadData() {
  getEmailList()
}

</script>
<style lang="scss" scoped>

.email-container {
  container-type: inline-size;
  display: grid;
  grid-template-rows: auto 1fr;
  padding: 0;
  font-size: 14px;
  color: var(--el-text-color-primary);
  overflow: hidden;
  height: 100%;
}

.load-error { padding: 8px 16px; }

.scroll {
  margin: 0;
  height: 100%;
  overflow: hidden;

  .virtual {
    will-change: scroll-position;
  }

  .empty {
    display: flex;
    justify-content: center;
    align-items: center;
    height: 100%;
    width: 100%;
  }

  .noLoading {
    display: flex;
    justify-content: center;
    align-items: center;
    padding: 15px 0 0 0;
    color: var(--secondary-text-color);
  }

  .follow-loading {
    height: 60px;
    display: flex;
    justify-content: center;
    align-items: center;
  }

  .loading {
    display: flex;
    justify-content: center;
    align-items: center;
    background: var(--loadding-background);
    height: 100%;
    width: 100%;
    position: absolute;
    z-index: 1;
    top: 0;
    left: 0;
  }

  .loading-show {
    transition: all 200ms ease 200ms;
    opacity: 1;
  }

  .loading-hide {
    pointer-events: none;
    transition: var(--loading-hide-transition);
    opacity: 0;
  }
  
  .search-separator {
    padding: 10px 15px;
    font-weight: 500;
    color: var(--el-text-color-secondary);
    background-color: var(--el-fill-color-light);
    font-size: 13px;
    margin: 8px 0;
    border-radius: 4px;
    text-align: center;
    position: sticky;
    top: 0;
    z-index: 10;
  }
}

.email-row {
  display: flex;
  align-items: center;
  width: 100%;
    // 行高唯一真源来自 JS 的 itemHeight（见 rowHeightCss），保证虚拟滚动预留高度 == 实渲高度
    height: v-bind(rowHeightCss);
    border-bottom: 1px solid var(--border-subtle);
    background: transparent;
    cursor: pointer;
    position: relative;
    transition: background 0.15s ease;
    padding: 0 16px;
    box-sizing: border-box;
    white-space: nowrap;
    overflow: hidden;

    @media (pointer: coarse) {
      user-select: none;
    }
    &.is-selected {
      background: var(--email-hover-background, rgba(2, 132, 199, 0.08)) !important;
      box-shadow: inset 3px 0 0 0 var(--el-color-primary, #0284c7);
    }
    &.density-compact {
      padding: 0 12px !important;
      .sender-name-text, .email-subject-text {
        font-size: 13px !important;
      }
    }
    &.density-comfortable {
      padding: 0 14px !important;
    }
    &.density-default {
      padding: 0 16px !important;
    }

    // 窄屏两行化：固定行高（由 rowHeightCss 提供），仅调整内边距，绝不用 height:auto 破坏虚拟滚动契约
    @media (max-width: 767px) {
      &.density-compact, &.density-comfortable, &.density-default {
        padding-top: 0 !important;
        padding-bottom: 0 !important;
      }
    }

    &:hover {
      background-color: var(--email-hover-background);
      z-index: 0;
    }

    .unread-bar {
      height: 24px;
      width: 4px;
      background: var(--el-color-primary);
      border-radius: 4px;
      position: absolute;
      left: 2px;
      top: 50%;
      transform: translateY(-50%);
    }

    .checkbox, .all-email-checkbox {
      display: flex;
      align-items: center;
      justify-content: center;
      margin-right: 8px;
      flex-shrink: 0;
    }

    .pc-star {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      margin-right: 8px;
      flex-shrink: 0;
      cursor: pointer;
      color: var(--text-muted);
      transition: transform 0.15s ease;

      &:hover {
        transform: scale(1.15);
        color: var(--star-color, #f5c542);
      }
    }

    .no-star-spacer {
      width: 4px;
      flex-shrink: 0;
    }

    .email-row-content {
      flex: 1;
      display: flex;
      align-items: center;
      min-width: 0;
      overflow: hidden;
      white-space: nowrap;

      // 窄屏两行化：用 grid 显式分区，保证「发件人 + 时间」同处第一行、主题独占第二行。
      // 行数恒定 => 行高恒定 => 与虚拟滚动 itemHeight 严格一致（flex-wrap 会因内容宽度不定而溢出到第三行）
      @media (max-width: 767px) {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        grid-template-areas:
          "sender right"
          "main   main";
        align-items: center;
        row-gap: 2px;
      }
    }

    .email-sender-area {
      flex: 0 0 200px;
      max-width: 220px;
      min-width: 140px;
      display: flex;
      align-items: center;
      overflow: hidden;
      white-space: nowrap;
      padding-right: 12px;
      box-sizing: border-box;

      @container (max-width: 600px) {
        flex: 0 0 130px;
        max-width: 130px;
      }

      @media (max-width: 767px) {
        grid-area: sender;
        flex: none;
        max-width: none;
        min-width: 0;
        padding-right: 8px;
      }

      &.is-unread {
        .sender-name-text {
          font-weight: 700;
          color: var(--text-primary);
        }
      }

      .email-status {
        display: flex;
        align-items: center;
        gap: 4px;
        margin-right: 6px;
        flex-shrink: 0;
      }

      .sender-name-wrap {
        display: inline-flex;
        align-items: center;
        max-width: 100%;
        min-width: 0;
        overflow: hidden;
        white-space: nowrap;

        .sender-name-text {
          font-size: 13.5px;
          font-weight: 500;
          color: var(--text-primary);
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
          flex-shrink: 1;
          min-width: 0;
        }

        .thread-count-badge {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          font-size: 11px;
          font-weight: 700;
          margin-left: 6px;
          flex-shrink: 0;
          background: rgba(91, 110, 245, 0.12);
          color: var(--accent-primary);
          padding: 0 5px;
          border-radius: 4px;
          height: 16px;
          line-height: 16px;
        }

        .official-verified-badge {
          display: inline-flex;
          align-items: center;
          flex-shrink: 0;
        }
      }
    }

    .email-main-area {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
      padding-right: 16px;
      font-size: 13px;

      // 窄屏：主题区整行铺满（两行化第二行）
      @media (max-width: 767px) {
        grid-area: main;
        flex: none;
        min-width: 0;
        padding-right: 0;
      }

      .code-tag {
        flex: 0 0 auto;
        max-width: 160px;
        height: 20px;
        line-height: 20px;
        font-size: 12px;
        color: var(--accent-primary);
        background: var(--accent-muted);
        padding: 0 6px;
        border-radius: 4px;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        cursor: pointer;
        margin-right: 6px;
      }

      .subject-and-snippet {
        display: inline-flex;
        align-items: center;
        max-width: 100%;
        min-width: 0;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;

        .email-subject-text {
          font-size: 13.5px;
          font-weight: 500;
          color: var(--text-primary);
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
          flex-shrink: 0;
          max-width: 100%;

          &.is-unread {
            font-weight: 700;
            color: var(--text-primary);
          }
        }

        .email-snippet-text {
          font-size: 13px;
          color: var(--text-muted);
          font-weight: 400;
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
          min-width: 0;
          flex: 1;
        }

        // 窄屏：主题独占第二行完整呈现，摘要隐藏
        @media (max-width: 767px) {
          .email-snippet-text {
            display: none;
          }
        }
      }

      .user-info {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        margin-left: 12px;
        color: var(--text-muted);
        font-size: 11px;
        flex-shrink: 0;

        .user, .account {
          display: inline-flex;
          align-items: center;
          gap: 3px;
          max-width: 180px;
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
        }
      }
    }

    .email-right {
      flex: 0 0 95px;
      text-align: right;
      font-size: 12px;
      color: var(--text-muted);
      white-space: nowrap;
      display: flex;
      align-items: center;
      justify-content: flex-end;
      flex-shrink: 0;

      // 窄屏：与发件人同处第一行右侧，宽度随内容自适应
      @media (max-width: 767px) {
        grid-area: right;
        flex: none;
      }

      .email-time.is-unread {
        font-weight: 700;
        color: var(--text-primary);
      }
    }
  }


.phone-star {
  display: none;
}

.pc-star {
  display: flex;
  width: 40px;
}

@container (max-width: 800px) {
  .pc-star {
    display: none;
  }
  .phone-star {
    display: block;
    align-self: end;
    padding-right: 16px;
    padding-top: 8px;
  }
  .star-pd {
    padding-top: 6px !important;
  }
}

.email-time {
  padding-right: v-bind(timePaddingRight);
}

:deep(.el-scrollbar__view) {
  height: 100%;
}

.header-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  height: 48px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  padding: 0 16px;

  .header-left {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    position: relative;
    column-gap: 12px;
    row-gap: 8px;
    padding-left: 12px;
    color: var(--text-secondary);
  }

  .header-right {
    display: flex;
    align-items: center;
    color: var(--text-secondary);
    font-size: 12px;
    gap: 12px;

    .email-count {
      white-space: nowrap;
    }
  }

  .icon {
    font-size: 18px;
    cursor: pointer;
    transition: color 0.15s;
    &:hover {
      color: var(--text-primary);
    }
  }

  .more-icon {
    font-size: 18px;
  }
}

.del-status {
  color: var(--el-color-info);
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  bottom: 1px;
}



.right-dropdown-item {
  display: flex;
  gap: 10px;
}

:deep(.el-dropdown-menu__item:last-child) {
  padding-bottom: 10px;
}

:deep(.el-dropdown-menu__item:first-child) {
  padding-top: 10px;
}

:deep(.el-dropdown-menu__item) {
  padding-right: 14px;
  padding-left: 14px;
}

.unread-bar {
  height: 24px;
  width: 4px;
  background: var(--el-color-primary);
  border-radius: 4px;
  position: absolute;
  left: 2px;
  top: 50%;
  transform: translateY(-50%);
}

.quick-actions {
  display: none;
  gap: 12px;
  align-items: center;
  padding-right: 15px;
}

.email-row:hover .email-time {
  display: none;
}

.email-row:hover .quick-actions {
  display: flex;
}

.quick-icon {
  color: var(--secondary-text-color);
  cursor: pointer;
}

.quick-icon:hover {
  color: var(--el-color-primary);
}

ul {
  list-style: none;
  padding: 0;
  margin: 0;
}

.snooze-dialog {
  margin-top: 10vh !important;
  border-radius: 12px;
}
</style>
