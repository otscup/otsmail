<template>
  <div class="box mail-detail" v-if="email">
    <div class="header-actions">
      <el-tooltip :content="$t('backToList')" placement="bottom">
        <Icon class="icon" icon="material-symbols-light:arrow-back-ios-new" width="20" height="20" @click="handleBack"/>
      </el-tooltip>
      <Icon v-perm="'email:delete'" class="icon" icon="uiw:delete" width="16" height="16" @click="handleDelete"/>
      <span class="star" v-if="emailStore.contentData.showStar">
        <Icon class="icon" @click="changeStar" v-if="email.isStar" icon="fluent-color:star-16" width="20" height="20"/>
        <Icon class="icon" @click="changeStar" v-else icon="solar:star-line-duotone" width="18" height="18"/>
      </span>
      <el-tooltip v-if="email.type === 0"
                  :content="email.spam ? $t('unmarkSpam') : $t('markSpam')"
                  placement="top">
        <Icon class="icon" @click="toggleSpam"
              :icon="email.spam ? 'fluent:mail-read-20-regular' : 'mdi:email-remove'" width="20" height="20"/>
      </el-tooltip>
      <el-dropdown trigger="click" @command="moveCurrentTo" :teleported="false">
        <Icon class="icon" icon="mdi:folder-move-outline" width="20" height="20" :title="$t('moveToCategory')"/>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item v-for="item in categories" :key="item.key" :command="item.key"
                              :disabled="email.category === item.key">
              <div class="move-category-item">
                <Icon :icon="item.icon" width="18" height="18"/>
                <span>{{ $t(item.label) }}</span>
              </div>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <el-dropdown trigger="click" @command="learnCurrent" :teleported="false">
        <Icon class="icon" icon="mdi:brain" width="20" height="20" :title="$t('learnCategory')"/>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item v-for="item in categories" :key="item.key" :command="item.key">
              <div class="move-category-item">
                <Icon :icon="item.icon" width="18" height="18"/>
                <span>{{ $t('learnAs', {category: $t(item.label)}) }}</span>
              </div>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <el-tooltip v-if="email.listUnsubscribe" :content="$t('unsubscribe')" placement="top">
        <Icon class="icon" icon="mdi:email-off-outline" width="20" height="20" @click="unsubscribeCurrent"/>
      </el-tooltip>
      <button type="button" class="reader-summary-btn" :class="{active: showSummary}" @click="toggleSummary">
        <Icon icon="mdi:star-four-points" width="16" height="16"/><span>AI Brief</span>
      </button>
      <el-tooltip v-if="email.type === 1 && [3,5,8].includes(email.status)" :content="$t('retrySend')" placement="bottom">
        <Icon class="icon" :class="{ 'is-loading': retrying }" icon="mdi:refresh" width="20" height="20" @click="retrySend"/>
      </el-tooltip>
      <el-tooltip v-if="emailStore.contentData.showReply" :content="$t('reply')" placement="bottom">
        <Icon class="icon" v-perm="'email:send'" @click="openReply" icon="la:reply" width="21" height="21" />
      </el-tooltip>
      <el-tooltip v-if="emailStore.contentData.showReply" :content="$t('replyAll')" placement="bottom">
        <Icon class="icon" v-perm="'email:send'" @click="openReplyAll" icon="mdi:reply-all" width="21" height="21" />
      </el-tooltip>
      <el-tooltip v-if="emailStore.contentData.showReply" :content="$t('forward')" placement="bottom">
        <Icon class="icon" v-perm="'email:send'" @click="openForward" icon="iconoir:arrow-up-right" width="20" height="20" />
      </el-tooltip>
      <el-tooltip :content="$t('shareEmail')" placement="bottom">
        <Icon class="icon" icon="mdi:share-variant-outline" width="20" height="20" @click="openShareEmail"/>
      </el-tooltip>
      <el-tooltip
          :content="translationState === 'translated' ? $t('showOriginal') : $t('translate')"
          placement="top">
        <el-dropdown trigger="click" @command="onTranslateCmd" :teleported="false">
          <Icon
              class="icon"
              :class="{ 'translating': translationState === 'loading' }"
              :icon="translationState === 'translated' ? 'mdi:translate-off' : 'mdi:translate'"
              width="20" height="20"/>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item v-for="l in targetLangs" :key="l.code" :command="l.code">
                {{ l.name }}
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </el-tooltip>
    </div>
    <div></div>
    <el-scrollbar class="scrollbar">
      <div class="container">
        <div class="email-title">
          {{ displaySubject }}
        </div>
        <div class="content">
          <div class="email-info" :class="{ expanded: detailsOpen }" @click="detailsOpen = !detailsOpen">
            <div class="reader-avatar"><span>{{ senderInitial(email.name) }}</span></div>
            <div class="email-info-main">
              <div class="send"><span class="send-source">{{$t('from')}}</span>
                <div class="send-name">
                  <el-tooltip :content="email.sendEmail" :disabled="!email.name || !email.sendEmail" placement="top">
                    <span class="send-name-title">{{ email.name || email.sendEmail }}</span>
                  </el-tooltip>
                  <el-tooltip :content="$t('contactAddQuick')" placement="top">
                    <Icon class="add-contact-inline" icon="mdi:account-plus-outline" width="18" height="18"
                          @click.stop="addSenderContact"/>
                  </el-tooltip>
                </div>
              </div>
              <div class="receive" v-if="detailsOpen">
                <span class="source">{{$t('recipient')}}</span>
                <span class="receive-email">
                  <template v-for="(item, index) in recipientList" :key="item.address + index">
                    <el-tooltip :content="item.address" :disabled="!item.name" placement="top">
                      <span>{{ item.name || item.address }}</span>
                    </el-tooltip><span v-if="index < recipientList.length - 1">, </span>
                  </template>
                </span>
              </div>
              <div class="date" v-if="detailsOpen">
                <div>{{ formatDetailDate(email.createTime) }}</div>
              </div>
              <button type="button" class="detail-toggle" :aria-expanded="detailsOpen" @click.stop="detailsOpen = !detailsOpen">
                <Icon :icon="detailsOpen ? 'mdi:chevron-up' : 'mdi:chevron-down'" width="18" height="18"/>
              </button>
            </div>
            <el-alert v-if="email.status === 3" :closable="false" :title="toMessage(email.message)" class="email-msg" type="error" show-icon />
            <el-alert v-if="email.status === 4" :closable="false" :title="$t('complained')" class="email-msg" type="warning" show-icon />
            <el-alert v-if="email.status === 5" :closable="false" :title="$t('delayed')" class="email-msg" type="warning" show-icon />
          </div>
          <div v-if="threadLoading" class="thread-history-loading">
            <el-skeleton :rows="2" animated />
          </div>
          <div v-else-if="threadMessages.length > 0" class="thread-history">
            <div class="thread-history-head">
              <Icon icon="mdi:forum-outline" width="16" height="16"/>
              <span>{{ $t('threadHistory') }}</span>
              <b>{{ threadMessages.length + 1 }}</b>
            </div>
            <div v-for="msg in threadMessages" :key="msg.emailId" class="thread-msg"
                 :class="{ expanded: isThreadExpanded(msg) }">
              <button type="button" class="thread-msg-head" @click="toggleThreadMessage(msg)">
                <span class="thread-avatar">{{ senderInitial(msg.name || msg.sendEmail) }}</span>
                <span class="thread-meta">
                  <span class="thread-name">{{ msg.name || msg.sendEmail }}</span>
                  <span class="thread-snippet">{{ msg.text }}</span>
                </span>
                <span class="thread-time">{{ formatDetailDate(msg.createTime) }}</span>
                <Icon :icon="isThreadExpanded(msg) ? 'mdi:chevron-up' : 'mdi:chevron-down'" width="18" height="18"/>
              </button>
              <div v-if="isThreadExpanded(msg)" class="thread-body">
                <div v-if="threadDetailLoading[msg.emailId]" class="thread-body-loading">
                  <el-skeleton :rows="4" animated />
                </div>
                <ShadowHtml v-else-if="threadDetails[msg.emailId]?.content" class="shadow-html thread-shadow"
                            :html="formatImage(threadDetails[msg.emailId].content)"
                            :show-quote-label="$t('showQuotedText')"
                            :hide-quote-label="$t('hideQuotedText')"/>
                <pre v-else class="email-text thread-text">{{ threadDetails[msg.emailId]?.text || msg.text }}</pre>
              </div>
            </div>
          </div>
          <el-alert v-if="senderUnverified" class="sender-risk" type="warning" :closable="false" show-icon
                    :title="$t('senderUnverified')" :description="$t('senderUnverifiedDesc')" />
          <div v-if="calendarEvent" class="calendar-card">
            <Icon icon="mdi:calendar-clock" width="22" height="22"/>
            <div class="calendar-main">
              <strong>{{ calendarEvent.summary }}</strong>
              <small>{{ calendarEvent.when }}</small>
            </div>
            <el-button size="small" type="primary" plain @click.stop="downloadAttachment(calendarEvent.att)">{{ $t('addToCalendar') }}</el-button>
          </div>
          <div v-if="email.code || email.otpLink" class="otp-bar">
            <button v-if="email.code" type="button" class="otp-chip" @click="copyOtp">
              <Icon icon="fluent-color:clipboard-24" width="16" height="16"/>
              {{ $t('codeLabel') }}{{ email.code }}
            </button>
            <a v-if="email.otpLink" class="otp-link" :href="email.otpLink" target="_blank" rel="noopener noreferrer">
              {{ $t('openVerifyLink') }}
              <Icon icon="mdi:open-in-new" width="14" height="14"/>
            </a>
          </div>
          <div v-if="showSummary" class="ai-summary-card">
            <div class="ai-summary-head">
              <Icon icon="mdi:creation" width="18" height="18"/>
              <b>AI Brief</b><span>AI 摘要</span>
              <button type="button" class="summary-refresh" :disabled="summaryLoading" @click="loadSummary">
                <Icon icon="ion:reload" width="14" height="14" :class="{spinning: summaryLoading}"/>
              </button>
              <button type="button" class="summary-close" @click="showSummary = false">×</button>
            </div>
            <div v-if="summaryLoading" class="ai-summary-loading">Summarizing this thread…</div>
            <div v-else-if="summaryError" class="ai-summary-error">{{ summaryError }}</div>
            <div v-else class="ai-summary-text">{{ summary }}</div>
          </div>
          <el-alert
              v-if="translationState === 'translated'"
              type="info"
              :closable="false"
              class="translation-banner"
              show-icon>
            <span>{{ $t('translatedFrom', { lang: sourceLang || $t('langUnknown') }) }}</span>
            <el-link type="primary" @click="toggleOriginal">&nbsp;{{ $t('showOriginal') }}</el-link>
          </el-alert>
          <el-scrollbar class="htm-scrollbar" :class="email.attList.length === 0 ? 'bottom-distance' : ''">
            <!-- 列表投影只带截断正文：正文就绪前先给稳定骨架，别把半截 HTML 画成空框 -->
            <div v-if="detailLoading" class="detail-body-skeleton"><el-skeleton :rows="7" animated /></div>
            <template v-else>
              <div v-if="detailError" class="detail-body-error">
                <span>{{ $t('loadFailed') }}</span>
                <button type="button" @click="loadFullDetail">{{ $t('retry') }}</button>
              </div>
              <ShadowHtml class="shadow-html" :html="formatImage(displayContent)" v-if="displayContent"
                        :show-quote-label="$t('showQuotedText')"
                        :hide-quote-label="$t('hideQuotedText')" />
              <pre v-else class="email-text" >{{email.text}}</pre>
            </template>

          </el-scrollbar>
          <div class="detail-actions" v-if="emailStore.contentData.showReply" v-perm="'email:send'">
            <el-button round @click="openReply">
              <Icon icon="la:reply" width="17" height="17"/>&nbsp;{{ $t('reply') }}
            </el-button>
            <el-button round @click="openReplyAll">
              <Icon icon="mdi:reply-all" width="17" height="17"/>&nbsp;{{ $t('replyAll') }}
            </el-button>
            <el-button round @click="openForward">
              <Icon icon="iconoir:arrow-up-right" width="17" height="17"/>&nbsp;{{ $t('forward') }}
            </el-button>
          </div>
          <div class="att" v-if="email.attList.length > 0">
            <div class="att-title">
              <span>{{$t('attachments')}}</span>
              <span>{{$t('attCount',{total: email.attList.length})}}</span>
            </div>
            <div class="att-box">

              <div class="att-item" v-for="att in email.attList" :key="att.attId">
                <div class="att-icon" @click="openAttachment(att)">
                  <Icon v-bind="getIconByName(att.filename)" />
                </div>
                <div class="att-name" @click="openAttachment(att)">
                  <span class="att-filename">{{ att.filename }}</span>
                  <span class="att-share-line">
                    <span class="att-share-tag" :class="{on: (attShareMap[att.attId]?.activeCount || 0) > 0}">
                      {{ (attShareMap[att.attId]?.activeCount || 0) > 0 ? $t('shareActive') : $t('shareInactive') }}
                    </span>
                    <span>{{ $t('shareViews') }} {{ attShareMap[att.attId]?.viewCount || 0 }}</span>
                    <span>·</span>
                    <span>{{ $t('shareDownloads') }} {{ attShareMap[att.attId]?.downloadCount || 0 }}</span>
                  </span>
                </div>
                <div class="att-size">{{ formatBytes(att.size) }}</div>
                <div class="opt-icon att-icon">
                  <Icon v-if="onlyOfficeEnabled && isOnlyOffice(att.filename)" icon="mdi:file-edit-outline" width="22" height="22" title="编辑（ONLYOFFICE）" @click="openOnlyOffice(att)"/>
                  <Icon icon="mdi:share-variant-outline" width="22" height="22" :title="$t('shareFile')" @click.stop="openShareAttachment(att)"/>
                  <Icon v-if="isImage(att.filename) || isPreviewable(att.filename) || isOnlyOffice(att.filename) || isCsv(att.filename) || isMarkdown(att.filename)" icon="hugeicons:view" width="22" height="22" title="预览" @click="openAttachment(att)"/>
                  <a :href="fileUrl(att)" download @click.prevent="downloadAttachment(att)">
                    <Icon icon="system-uicons:push-down" width="22" height="22"/>
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </el-scrollbar>
    <el-image-viewer
        v-if="showPreview"
        :url-list="srcList"
        show-progress
        @close="showPreview = false"
    />
    <ShareDialog v-model="shareVisible" :target="shareTarget" @created="loadAttachmentShareStats"/>
    <el-dialog v-model="showAttachmentPreview" :title="attachmentName" width="min(1000px, 94vw)"
               :fullscreen="attachmentFullscreen" class="att-preview-dialog" destroy-on-close
               @closed="attachmentFullscreen = false">
      <div ref="attachmentPreviewRef" class="att-preview-shell" :class="{ fullscreen: attachmentFullscreen }">
        <div class="att-preview-head">
          <span>{{ attachmentName }}</span>
          <el-tooltip :content="attachmentFullscreen ? '退出全屏' : '放大全屏'" placement="bottom">
            <button type="button" class="att-preview-expand" @click="toggleAttachmentFullscreen">
              <Icon :icon="attachmentFullscreen ? 'mdi:fullscreen-exit' : 'mdi:fullscreen'" width="22" height="22"/>
            </button>
          </el-tooltip>
          <button type="button" class="att-preview-expand" title="关闭" @click="closeAttachmentPreview">
            <Icon icon="mdi:close" width="22" height="22"/>
          </button>
        </div>
        <div v-if="attachmentKind === 'csv'" class="att-csv-wrap">
          <div v-if="attachmentCsvLoading" class="att-preview-note">正在读取 CSV…</div>
          <div v-else-if="attachmentCsvError" class="att-preview-note error">{{ attachmentCsvError }}</div>
          <table v-else class="att-csv-table">
            <tbody>
              <tr v-for="(row, ri) in attachmentCsv" :key="ri">
                <td v-for="(cell, ci) in row" :key="ci">{{ cell }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-else-if="attachmentKind === 'markdown'" class="att-md-wrap">
          <div v-if="attachmentMdLoading" class="att-preview-note">正在读取 Markdown…</div>
          <div v-else-if="attachmentMdError" class="att-preview-note error">{{ attachmentMdError }}</div>
          <article v-else class="att-md" v-html="attachmentMarkdown"></article>
        </div>
        <div v-else ref="officeWrapRef" class="att-frame-wrap">
          <div v-if="attachmentKind === 'office' && officeLoading" class="att-preview-note">正在加载 ONLYOFFICE 编辑器…</div>
          <iframe v-if="attachmentUrl" :src="attachmentUrl" class="att-preview-frame"
                  :sandbox="attachmentKind === 'iframe' && !attachmentUrl.startsWith('https://view.officeapps.live.com') && !isPdf(attachmentName) ? 'allow-scripts allow-forms allow-popups' : undefined"
                  :style="attachmentKind === 'office' ? officeFrameStyle : undefined"
                  :title="attachmentName" @load="officeLoading = false"/>
        </div>
      </div>
    </el-dialog>
  </div>
</template>
<script setup>
import ShadowHtml from '@/components/shadow-html/index.vue'
import ShareDialog from '@/components/share-dialog/index.vue'
import {reactive, ref, watch, onMounted, onUnmounted, nextTick} from "vue";
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import {useRouter} from 'vue-router'
import {ElMessage, ElMessageBox} from 'element-plus'
import {emailDelete, emailRead, emailDetail, emailSpam, emailSpamCancel, emailMoveCategory, emailRetry, emailLearn, emailThread} from "@/request/email.js";
import {Icon} from "@iconify/vue";
import {useEmailStore} from "@/store/email.js";
import {useAccountStore} from "@/store/account.js";
import {formatDetailDate} from "@/utils/day.js";
import {starAdd, starCancel} from "@/request/star.js";
import {getExtName, formatBytes} from "@/utils/file-utils.js";
import {cvtR2Url,toOssDomain} from "@/utils/convert.js";
import {getIconByName} from "@/utils/icon-utils.js";
import {hasVisibleOverlay, isImeComposing, isTypingTarget} from "@/utils/shortcut-utils.js";
import {useSettingStore} from "@/store/setting.js";
import {allEmailDelete} from "@/request/all-email.js";
import {useUiStore} from "@/store/ui.js";
import {useI18n} from "vue-i18n";
import {EmailUnreadEnum} from "@/enums/email-enum.js";
import {translateEmail} from "@/request/translation.js";
import {aiSummary} from "@/request/ai.js";
import {contactAdd} from "@/request/contact.js";
import {attachmentShareStats} from "@/request/share.js";
import {computed} from "vue";

const uiStore = useUiStore();
const settingStore = useSettingStore();
const accountStore = useAccountStore();
const emailStore = useEmailStore();
const props = defineProps({
  embedded: { type: Boolean, default: false }
})
const emit = defineEmits(['close'])
const router = useRouter()
const email = emailStore.contentData.email
// 列表投影会把 content 截断到 2000 字符（text 4000），首帧常常只剩空壳样式块。
// 详情回来之前用稳定骨架占位，避免先出现一个空框再跳变。
const detailLoading = ref(false)
const detailError = ref(false)

function rowContentIncomplete(row) {
  const html = String(row?.content || '')
  const text = String(row?.text || '')
  return !html.trim() || html.length >= 2000 || (!html.trim() && text.length >= 4000)
}

detailLoading.value = !!(email && rowContentIncomplete(email))
const senderUnverified = computed(() => email?.authDmarc === 'fail' || (email?.authDmarc !== 'pass' && email?.authSpf === 'fail'))
const calendarEvent = ref(null)

function icsValue(text, key) {
  const line = String(text || '').split(/\r?\n/).find(item => item.startsWith(key + ':') || item.startsWith(key + ';'))
  return line ? line.slice(line.indexOf(':') + 1).replace(/\\n/g, ' ').trim() : ''
}

async function loadCalendarEvent() {
  calendarEvent.value = null
  const att = (email?.attList || []).find(item => /\.ics$/i.test(item.filename || '') || item.mimeType === 'text/calendar')
  if (!att) return
  try {
    const text = await (await fetch(cvtR2Url(att.key))).text()
    const rawStart = icsValue(text, 'DTSTART')
    const when = rawStart
      ? rawStart.replace(/^(\d{4})(\d{2})(\d{2})T?(\d{2})?(\d{2})?.*/, '$1-$2-$3 $4:$5').trim()
      : ''
    calendarEvent.value = {att, summary: icsValue(text, 'SUMMARY') || att.filename, when}
  } catch {
    calendarEvent.value = {att, summary: att.filename, when: ''}
  }
}
const showPreview = ref(false)
const retrying = ref(false)
const showAttachmentPreview = ref(false)
const attachmentUrl = ref('')
const attachmentName = ref('')
const attachmentPreviewRef = ref(null)
const attachmentKind = ref('iframe')
const attachmentMarkdown = ref('')
const attachmentMdLoading = ref(false)
const officeWrapRef = ref(null)
const officeFitScale = ref(0.8)
let officeResizeObserver = null
// Virtual viewport large enough for OnlyOffice's chrome + a full A4 page; the whole iframe is scaled to fit.
const OFFICE_VIEWPORT = { width: 1280, height: 1600 }
const officeFrameStyle = computed(() => {
  if (attachmentFullscreen.value) {
    return { width: '100%', height: '100%', position: 'static', transform: 'none' }
  }
  return {
    width: `${OFFICE_VIEWPORT.width}px`,
    height: `${OFFICE_VIEWPORT.height}px`,
    position: 'absolute',
    left: '50%',
    top: '50%',
    transform: `translate(-50%, -50%) scale(${officeFitScale.value})`,
    transformOrigin: 'center center'
  }
})
function fitOfficeFrame() {
  const el = officeWrapRef.value
  if (!el) return
  const w = el.clientWidth || 0, h = el.clientHeight || 0
  if (!w || !h) return
  officeFitScale.value = Math.min(w / OFFICE_VIEWPORT.width, h / OFFICE_VIEWPORT.height, 1)
}
function bindOfficeResize() {
  if (officeResizeObserver) officeResizeObserver.disconnect()
  if (!officeWrapRef.value) return
  fitOfficeFrame()
  officeResizeObserver = new ResizeObserver(fitOfficeFrame)
  officeResizeObserver.observe(officeWrapRef.value)
}
watch([showAttachmentPreview, attachmentKind], async ([show, kind]) => {
  if (show && kind === 'office') { await nextTick(); bindOfficeResize() }
  else if (officeResizeObserver) { officeResizeObserver.disconnect(); officeResizeObserver = null }
})
const attachmentMdError = ref('')
const attachmentFullscreen = ref(false)
const attachmentCsv = ref([])
const attachmentCsvLoading = ref(false)
const attachmentCsvError = ref('')
const officeLoading = ref(false)
const showSummary = ref(false)
const detailsOpen = ref(false)
// ---- 分享 ----
const shareVisible = ref(false)
const shareTarget = ref(null)
const attShareMap = ref({})

async function loadAttachmentShareStats() {
  const emailId = emailStore.contentData.email?.emailId
  if (!emailId) {
    attShareMap.value = {}
    return
  }
  try {
    attShareMap.value = await attachmentShareStats(emailId) || {}
  } catch {
    attShareMap.value = {}
  }
}

watch(() => emailStore.contentData.email?.emailId, loadAttachmentShareStats, {immediate: true})

function openShareEmail() {
  if (!email?.emailId) return
  shareTarget.value = {
    kind: 0,
    emailId: email.emailId,
    title: displaySubject.value || email.subject || 'Email'
  }
  shareVisible.value = true
}

function openShareAttachment(att) {
  if (!email?.emailId || !att?.attId) return
  shareTarget.value = {
    kind: 1,
    emailId: email.emailId,
    attId: att.attId,
    title: att.filename || 'Attachment'
  }
  shareVisible.value = true
}
// ---- 会话历史 ----
const threadMessages = ref([])
const threadLoading = ref(false)
const expandedThreadIds = ref([])
const threadDetails = reactive({})
const threadDetailLoading = reactive({})
let loadedThreadKey = ''
const summary = ref('')
const summaryLoading = ref(false)
const summaryError = ref('')
const srcList = reactive([])
const recipientList = computed(() => {
  let list = email.recipient
  if (typeof list === 'string') { try { list = JSON.parse(list || '[]') } catch { list = [] } }
  if (!Array.isArray(list)) list = list ? [list] : []
  return list.map(item => {
    if (typeof item === 'string') return {name: '', address: item.trim()}
    return {
      name: String(item?.name || '').trim(),
      address: String(item?.address || item?.email || '').trim()
    }
  }).filter(item => item.name || item.address)
})

async function loadSummary() {
  if (!email?.emailId) return
  summaryLoading.value = true
  summaryError.value = ''
  try {
    const data = await aiSummary(email.emailId, settingStore.lang === 'en' ? 'en' : 'zh')
    summary.value = data?.text || ''
    if (!summary.value) summaryError.value = 'No summary returned.'
  } catch (e) {
    summaryError.value = e?.message || 'AI summary unavailable.'
  } finally {
    summaryLoading.value = false
  }
}

function toggleSummary() {
  showSummary.value = !showSummary.value
  if (showSummary.value && !summary.value && !summaryLoading.value) loadSummary()
}

function senderInitial(name) {
  const v = String(name || email?.sendEmail || '?').trim()
  if (/^[\u3400-\u9fff]/.test(v)) return v.slice(0, 1)
  return v.split(/\s+/).map(x => x[0] || '').join('').slice(0, 2).toUpperCase() || '?'
}

// ---- 会话历史：当前邮件作为主体，其余邮件折叠展示，点击逐封加载 ----
async function loadThreadHistory() {
  const key = email?.threadKey
  if (!key || key === loadedThreadKey) return
  loadedThreadKey = key
  threadLoading.value = true
  try {
    const data = await emailThread(key)
    const list = (data.list || []).filter(msg => Number(msg.emailId) !== Number(email.emailId))
    threadMessages.value = list
    if (emailStore.contentData.showUnread) {
      const unreadIds = list
          .filter(msg => Number(msg.unread) === EmailUnreadEnum.UNREAD)
          .map(msg => msg.emailId)
      if (unreadIds.length > 0) {
        list.forEach(msg => { if (unreadIds.includes(msg.emailId)) msg.unread = EmailUnreadEnum.READ })
        emailRead(unreadIds).then(() => emailStore.emailScroll?.loadCategoryCounts?.())
      }
    }
  } catch (e) {
    threadMessages.value = []
  } finally {
    threadLoading.value = false
  }
}

function isThreadExpanded(msg) {
  return expandedThreadIds.value.includes(msg.emailId)
}

async function toggleThreadMessage(msg) {
  const index = expandedThreadIds.value.indexOf(msg.emailId)
  if (index > -1) {
    expandedThreadIds.value.splice(index, 1)
    return
  }
  expandedThreadIds.value.push(msg.emailId)
  if (threadDetails[msg.emailId] || threadDetailLoading[msg.emailId]) return
  threadDetailLoading[msg.emailId] = true
  try {
    threadDetails[msg.emailId] = await emailDetail(msg.emailId)
  } catch (e) {
    threadDetails[msg.emailId] = { content: '', text: msg.text || '' }
  } finally {
    threadDetailLoading[msg.emailId] = false
  }
}

async function copyOtp() {
  if (!email?.code) return
  try {
    await navigator.clipboard.writeText(email.code)
    ElMessage({message: t('copySuccessMsg'), type: 'success', plain: true})
  } catch (e) {
    ElMessage({message: t('copyFailMsg'), type: 'error', plain: true})
  }
}

async function addSenderContact() {
  if (!email?.sendEmail) return
  await contactAdd({
    name: email.name || '',
    email: email.sendEmail,
    groupName: '默认',
    remark: ''
  })
  ElMessage({message: t('contactAddSuccess'), type: 'success', plain: true})
}

const { t, locale } = useI18n()
const categories = [
  {key: 'primary', label: 'categoryPrimary', icon: 'mdi:inbox-outline'},
  {key: 'social', label: 'categorySocial', icon: 'mdi:account-group-outline'},
  {key: 'promotion', label: 'categoryPromotion', icon: 'mdi:tag-outline'},
  {key: 'updates', label: 'categoryUpdates', icon: 'mdi:bell-outline'},
  {key: 'important', label: 'categoryImportant', icon: 'mdi:star-outline'},
  {key: 'ads', label: 'categoryAds', icon: 'mdi:bullhorn-outline'},
  {key: 'spam', label: 'categorySpam', icon: 'mdi:alert-octagon-outline'},
]

// ---- 一键翻译 ----------------------------------------------------------
const targetLangs = [
  { code: 'zh', name: '简体中文' },
  { code: 'en', name: 'English' },
  { code: 'ja', name: '日本語' },
  { code: 'ko', name: '한국어' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'es', name: 'Español' },
  { code: 'ru', name: 'Русский' },
  { code: 'pt', name: 'Português' },
  { code: 'it', name: 'Italiano' },
]
const translationState = ref('idle') // 'idle' | 'loading' | 'translated'
const translatedSubject = ref('')
const translatedContent = ref('')
const sourceLang = ref('')
const lastLang = ref('')

const displaySubject = computed(() =>
  translationState.value === 'translated' ? translatedSubject.value : email.subject)
const displayContent = computed(() =>
  translationState.value === 'translated' ? translatedContent.value : email.content)

function toggleOriginal() {
  translationState.value = 'idle'
}

// 从下拉选具体语言
function onTranslateCmd(lang) {
  doTranslate(lang)
}

async function doTranslate(lang) {
  if (translationState.value === 'loading') return
  // 同一封、同一语言已翻过 → 直接展示缓存
  if (translatedContent.value && lastLang.value === lang) {
    translationState.value = 'translated'
    return
  }
  translationState.value = 'loading'
  try {
    const data = await translateEmail(email.emailId, lang)
    if (data.alreadyInTargetLang) {
      ElMessage({ message: t('alreadyInTargetLang'), type: 'info', plain: true })
      translationState.value = 'idle'
      return
    }
    translatedSubject.value = data.translatedSubject
    translatedContent.value = data.translatedContent
    sourceLang.value = data.sourceLang || ''
    lastLang.value = lang
    translationState.value = 'translated'
  } catch (e) {
    translationState.value = 'idle'
  }
}

// 切换邮件时清空翻译态
// 直接打开 /mail（刷新恢复失败）时 email 可能为 null，getter 里必须容忍
watch(() => [email?.emailId, settingStore.settings.aiSummaryMode], ([id, mode]) => {
  translationState.value = 'idle'
  translatedSubject.value = ''
  showSummary.value = false
  summary.value = ''
  summaryError.value = ''
  if (id && mode === 'auto') {
    showSummary.value = true
    loadSummary()
  }
  translatedContent.value = ''
  sourceLang.value = ''
  lastLang.value = ''
}, { immediate: true })

watch(() => accountStore.currentAccountId, () => {
  handleBack()
})

async function loadFullDetail() {
  if (!email?.emailId) return
  const needsBody = rowContentIncomplete(email)
  if (needsBody) detailLoading.value = true
  detailError.value = false
  try {
    const detail = await emailDetail(email.emailId)
    // 就地合并，保持模板 `email` 引用与响应式
    Object.assign(email, detail)
    loadCalendarEvent()
    // 详情里带回 threadKey 后加载会话历史（列表投影也带 threadKey）
    if (email.threadKey) loadThreadHistory()
  } catch (e) {
    // 失败给重试入口，不把截断正文当完整内容展示
    detailError.value = true
  } finally {
    detailLoading.value = false
  }
}

onMounted(async () => {
  document.addEventListener('fullscreenchange', onFullscreenChange)
  // T-02 edge: persisted contentData.email null -> no recoverable id, fall back to inbox list
  if (!email || !email.emailId) {
    if (!props.embedded) router.replace('/inbox')
    return
  }
  await loadFullDetail()
  if (emailStore.contentData.showUnread && email.unread === EmailUnreadEnum.UNREAD) {
    email.unread = EmailUnreadEnum.READ;
    emailStore.markListRead(email.emailId);
    emailRead([email.emailId]).then(() => emailStore.emailScroll?.loadCategoryCounts?.());
  }
  window.addEventListener('keydown', handleKeyDown);
})

onUnmounted(() => {
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  if (officeResizeObserver) { officeResizeObserver.disconnect(); officeResizeObserver = null }
  emailStore.contentData.showUnread = false;
  window.removeEventListener('keydown', handleKeyDown);
})

function handleKeyDown(event) {
  if (event.key !== 'Escape') return;
  if (event.defaultPrevented || isImeComposing(event)) return;
  if (showPreview.value) return;
  // 附件预览 / 分享等可见弹层交给 Element Plus 自己关
  if (hasVisibleOverlay()) return;
  // 输入框内先退出焦点，不直接关详情
  const active = document.activeElement;
  if (isTypingTarget(active)) {
    active.blur();
    event.preventDefault();
    return;
  }
  const writeBox = document.querySelector('.write-box');
  if (writeBox && writeBox.offsetParent !== null) return;
  handleBack();
}

function openReply() {
  uiStore.writerRef.openReply(email)
}

function openReplyAll() {
  uiStore.writerRef.openReplyAll(email)
}

function openForward() {
  uiStore.writerRef.openForward(email)
}

function toMessage(message) {
  return  message ? JSON.parse(message).message : '';
}

function formatImage(content) {
  content = content || '';
  const domain = settingStore.settings.r2Domain;
  return  content.replace(/{{domain}}/g, toOssDomain(domain) + '/');
}

function isPreviewable(filename) {
  return ['pdf', 'txt', 'text', 'json', 'log', 'xml', 'yml', 'yaml', 'ini'].includes(getExtName(filename))
}

function isCsv(filename) {
  return ['csv', 'tsv'].includes(getExtName(filename))
}

function isMarkdown(filename) {
  return ['md', 'markdown'].includes(getExtName(filename))
}

async function toggleAttachmentFullscreen() {
  const el = attachmentPreviewRef.value
  if (!document.fullscreenElement) {
    try {
      if (el?.requestFullscreen) {
        await el.requestFullscreen()
        attachmentFullscreen.value = true
        return
      }
    } catch (_) {}
    attachmentFullscreen.value = true
  } else {
    await document.exitFullscreen().catch(() => {})
    attachmentFullscreen.value = false
  }
}

function closeAttachmentPreview() {
  showAttachmentPreview.value = false
  attachmentFullscreen.value = false
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
}

function onFullscreenChange() {
  if (!document.fullscreenElement) attachmentFullscreen.value = false
  nextTick(fitOfficeFrame)
}

function parseCsv(text) {
  const rows = []
  let row = [], field = '', quoted = false
  for (let i = 0; i < text.length && rows.length < 500; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++ }
      else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(field); field = '' }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = '' }
    else if (ch !== '\r') field += ch
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  return rows
}

function isOnlyOffice(filename) {
  return ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf'].includes(getExtName(filename))
}

// 每个部署方自己配 OnlyOffice 页面；没配就完全不露出编辑入口（默认值 /onlyoffice.html 不是有效页面）
const onlyOfficeUrl = import.meta.env.VITE_ONLYOFFICE_URL || ''
const onlyOfficeEnabled = Boolean(onlyOfficeUrl)

function openOnlyOffice(att, readonly = false) {
  if (!onlyOfficeUrl) return
  const ext = getExtName(att.filename)
  const documentType = ['xls', 'xlsx', 'ods'].includes(ext) ? 'cell'
    : ['ppt', 'pptx', 'odp'].includes(ext) ? 'slide' : 'word'
  const config = {
    document: {
      url: fileUrl(att),
      title: att.filename,
      fileType: ext,
      key: `mail-${readonly ? 'view' : 'edit'}-${email.emailId}-${att.attId}`,
      permissions: { edit: !readonly, download: true, print: true }
    },
    documentType,
    editorConfig: { mode: readonly ? 'view' : 'edit', lang: settingStore.lang === 'zh' ? 'zh' : 'en' },
    width: '100%',
    height: '100%'
  }
  attachmentName.value = att.filename
  attachmentKind.value = 'office'
  attachmentFullscreen.value = false
  officeLoading.value = true
  attachmentUrl.value = `${onlyOfficeUrl}?docConfig=${encodeURIComponent(JSON.stringify(config))}`
  showAttachmentPreview.value = true
}

function openMicrosoftOffice(att) {
  attachmentName.value = att.filename
  attachmentKind.value = 'iframe'
  attachmentFullscreen.value = false
  officeLoading.value = false
  attachmentUrl.value = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(fileUrl(att))}`
  showAttachmentPreview.value = true
}

// 这些格式走 Microsoft Office Online（view.officeapps.live.com）渲染，
// 文件 URL 会交给第三方服务拉取，所以打开前必须让用户明确确认。
async function confirmOfficePreview(att) {
  try {
    await ElMessageBox.confirm(
      t('officePreviewConfirmText'),
      t('officePreviewConfirmTitle'),
      {
        confirmButtonText: t('officePreviewConfirmOk'),
        cancelButtonText: t('officePreviewConfirmCancel'),
        type: 'warning'
      }
    )
  } catch {
    // 取消 / 关闭：什么都不做，不留下空白预览面板
    return
  }
  openMicrosoftOffice(att)
}

function openAttachment(att) {
  if (isImage(att.filename)) return showImage(att)
  attachmentName.value = att.filename
  attachmentFullscreen.value = false
  if (isMarkdown(att.filename)) {
    attachmentKind.value = 'markdown'
    attachmentUrl.value = ''
    attachmentMarkdown.value = ''
    attachmentMdError.value = ''
    attachmentMdLoading.value = true
    showAttachmentPreview.value = true
    fetch(fileUrl(att)).then(r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return r.text()
    }).then(text => { attachmentMarkdown.value = DOMPurify.sanitize(marked.parse(text)) })
      .catch(e => { attachmentMdError.value = `Markdown load failed: ${e.message}` })
      .finally(() => { attachmentMdLoading.value = false })
    return
  }
  if (isCsv(att.filename)) {
    attachmentKind.value = 'csv'
    attachmentUrl.value = ''
    attachmentCsv.value = []
    attachmentCsvError.value = ''
    attachmentCsvLoading.value = true
    showAttachmentPreview.value = true
    fetch(fileUrl(att)).then(r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return r.text()
    }).then(text => { attachmentCsv.value = parseCsv(text) })
      .catch(e => { attachmentCsvError.value = `CSV 读取失败：${e.message}` })
      .finally(() => { attachmentCsvLoading.value = false })
    return
  }
  if (isOnlyOffice(att.filename)) {
    return confirmOfficePreview(att)
  }
  if (!isPreviewable(att.filename)) {
    downloadAttachment(att)
    return
  }
  attachmentKind.value = 'iframe'
  // 服务端对预览请求返回 Content-Disposition: inline；下载链接仍走 fileUrl（attachment）
  attachmentUrl.value = previewUrl(att)
  showAttachmentPreview.value = true
}

async function downloadAttachment(att) {
  try {
    const res = await fetch(fileUrl(att))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const url = URL.createObjectURL(await res.blob())
    const a = document.createElement('a')
    a.href = url
    a.download = att.filename || 'attachment'
    a.style.display = 'none'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (e) {
    ElMessage({ message: `下载失败：${e.message}`, type: 'error', plain: true })
  }
}

function showImage(att) {
  if (!isImage(att?.filename)) return;
  const url = fileUrl(att)
  srcList.length = 0
  srcList.push(url)
  showPreview.value = true
}

function isImage(filename) {
  return ['png', 'jpg', 'jpeg', 'bmp', 'gif','jfif'].includes(getExtName(filename))
}

function isPdf(filename) {
  return getExtName(filename) === 'pdf'
}

function fileUrl(att) {
  const url = att?.url || cvtR2Url(att?.key)
  return url?.startsWith('/') ? `${location.origin}${url}` : url
}

// 预览用 URL：带 preview=1 让 Worker 把 Content-Disposition 从 attachment 改成 inline，
// 否则 Chrome 会把 iframe 里的响应当成下载并显示「此页面已被 Chrome 屏蔽」。
function previewUrl(att) {
  const url = fileUrl(att)
  try {
    const parsed = new URL(url, location.origin)
    parsed.searchParams.set('preview', '1')
    return parsed.toString()
  } catch (e) {
    return url
  }
}

function formateReceive(recipient) {
  recipient = JSON.parse(recipient)
  return recipient.map(item => item.address).join(', ')
}

async function retrySend() {
  if (retrying.value) return
  retrying.value = true
  try {
    await emailRetry(email.emailId)
    ElMessage({message: t('retrySuccess'), type: 'success', plain: true})
    emailStore.emailScroll?.refreshList()
    window.dispatchEvent(new CustomEvent('otsmail:counts'))
  } catch (e) {
    ElMessage({message: e?.message || t('operationFailed'), type: 'error', plain: true})
  } finally {
    retrying.value = false
  }
}

function changeStar() {
  if (email.isStar) {
    email.isStar = 0;
    starCancel(email.emailId).then(() => {
      email.isStar = 0;
      emailStore.cancelStarEmailId = email.emailId
      setTimeout(() => emailStore.cancelStarEmailId = 0)
      emailStore.starScroll?.deleteEmail([email.emailId])
    }).catch((e) => {
      console.error(e)
      email.isStar = 1;
    })
  } else {
    email.isStar = 1;
    starAdd(email.emailId).then(() => {
      email.isStar = 1;
      emailStore.addStarEmailId = email.emailId
      setTimeout(() => emailStore.addStarEmailId = 0)
      emailStore.starScroll?.addItem(email)
    }).catch((e) => {
      console.error(e)
      email.isStar = 0;
    })
  }
}

// 标记 / 取消垃圾邮件（仅收到的邮件）
function toggleSpam() {
  const target = email.spam ? 0 : 1
  const req = target ? emailSpam : emailSpamCancel
  req(email.emailId).then(() => {
    email.spam = target
    // 手动标记垃圾/非垃圾同时训练该发件人，下一次收信直接生效。
    emailLearn(email.emailId, target ? 'spam' : 'primary').catch(() => {})
  })
}

async function unsubscribeCurrent() {
  const raw = String(email?.listUnsubscribe || '')
  const url = (raw.match(/<(https?:\/\/[^>]+)>/i) || [])[1] || (raw.match(/https?:\/\/[^\s,>]+/i) || [])[0]
  if (url) {
    if (/one-click/i.test(email?.listUnsubscribePost || '')) {
      try {
        await fetch(url, {
          method: 'POST',
          mode: 'cors',
          headers: {'Content-Type': 'application/x-www-form-urlencoded'},
          body: 'List-Unsubscribe=One-Click'
        })
        ElMessage.success(t('unsubscribeSent'))
        return
      } catch {
        // 跨域失败时退回打开链接
      }
    }
    window.open(url, '_blank', 'noopener')
    return
  }
  const mailto = (raw.match(/<mailto:([^>]+)>/i) || [])[1]
  if (mailto) {
    window.open(`mailto:${mailto}?subject=unsubscribe`, '_blank')
    return
  }
  ElMessage.warning(t('unsubscribeNoLink'))
}

async function learnCurrent(category) {
  try {
    let keyword = ''
    if (category === 'important') {
      const answer = await ElMessageBox.prompt(t('learnKeywordPrompt'), t('learnKeywordTitle'), {
        inputPlaceholder: t('learnKeywordPlaceholder'),
        confirmButtonText: t('confirm'),
        cancelButtonText: t('cancel'),
        inputValue: ''
      }).catch(() => null)
      if (!answer) return
      keyword = (answer.value || '').trim()
    }
    await emailLearn(email.emailId, category, keyword)
    const label = t(categories.find(item => item.key === category)?.label || 'categoryPrimary')
    ElMessage({message: t('learnedCategory', {category: label}), type: 'success', plain: true})
  } catch (e) {
    ElMessage({message: e?.message || t('operationFailed'), type: 'error', plain: true})
  }
}

async function moveCurrentTo(category) {
  try {
    await emailMoveCategory([email.emailId], category)
    email.category = category
    email.spam = category === 'spam' ? 1 : 0
    const label = t(categories.find(item => item.key === category)?.label || 'categoryPrimary')
    ElMessage({message: t('movedToCategory', {category: label}), type: 'success', plain: true})
    emailStore.emailScroll?.refreshList()
    window.dispatchEvent(new CustomEvent('otsmail:counts'))
  } catch (e) {
    ElMessage({message: e?.message || t('operationFailed'), type: 'error', plain: true})
  }
}

const handleBack = () => {
  if (props.embedded) {
    emit('close')
    return
  }
  router.back()
}

const handleDelete = () => {
  ElMessageBox.confirm(t('delEmailConfirm'), {
    confirmButtonText: t('confirm'),
    cancelButtonText: t('cancel'),
    type: 'warning'
  }).then(() => {
    if (emailStore.contentData.delType === 'logic') {
      emailDelete(email.emailId).then(() => {
        ElMessage({
          message: t('delSuccessMsg'),
          type: 'success',
          plain: true,
        })
        emailStore.deleteIds = [email.emailId]
      })
    } else  {

      allEmailDelete(email.emailId).then(() => {
        ElMessage({
          message: t('delSuccessMsg'),
          type: 'success',
          plain: true,
        })
        emailStore.deleteIds = [email.emailId]
      })
    }

    router.back()
  })
}
</script>
<style scoped lang="scss">
.box {
  height: 100%;
  overflow: hidden;
}

.header-actions {
  padding: 9px 15px 8px;
  display: flex;
  align-items: center;
  gap: 20px;
  box-shadow: var(--header-actions-border);
  font-size: 18px;
  .star {
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 21px;
  }
  .icon {
    cursor: pointer;
    transition: transform 120ms cubic-bezier(.2,.8,.2,1), background 120ms ease;
    &:active { transform: scale(.9); }
  }
}


.move-category-item {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 132px;
}


.scrollbar {
  height: calc(100% - 38px);
  width: 100%;
}

.container {
  font-size: 14px;
  padding-left: 20px;
  padding-right: 20px;
  padding-top: 10px;
  @media (max-width: 1023px) {
    padding-left: 15px;
    padding-right: 15px;
  }

  .email-title {
    font-size: 20px;
    font-weight: bold;
    margin-bottom: 10px;
  }

  .htm-scrollbar {
  }

  .content {
    display: flex;
    flex-direction: column;

    .att {
      margin-top: 30px;
      margin-bottom: 30px;
      border: 1px solid var(--light-border-color);
      padding: 14px;
      border-radius: 6px;
      width: fit-content;
      .att-box {
        min-width: min(410px,calc(100vw - 60px));
        max-width: 600px;
        display: grid;
        gap: 12px;
        grid-template-rows: 1fr;
      }

      .att-title {
        margin-bottom: 8px;
        display: flex;
        justify-content: space-between;
        span:first-child {
          font-weight: bold;
        }
      }

      .att-item {
        cursor: pointer;
        div {
          align-self: center;
        }
        background: var(--light-ill);
        padding: 5px 7px;
        border-radius: 4px;
        align-self: start;
        display: grid;
        grid-template-columns: auto 1fr auto auto;
        .att-icon {
          display: grid;
        }

        .att-size {
          color: var(--secondary-text-color);
        }

        .att-name {
          margin-left: 8px;
          margin-right: 8px;
          min-width: 0;
          display: flex;
          flex-direction: column;
          gap: 2px;
          .att-filename {
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            word-break: break-all;
          }
          .att-share-line {
            display: flex;
            align-items: center;
            gap: 5px;
            font-size: 11px;
            line-height: 1.2;
            color: var(--secondary-text-color);
            white-space: nowrap;
          }
          .att-share-tag {
            padding: 0 5px;
            border-radius: 3px;
            background: rgba(0, 0, 0, .06);
            color: var(--secondary-text-color);
            &.on {
              color: #18a058;
              background: rgba(24, 160, 88, .1);
            }
          }
        }

        .att-image {
          width: 60px;
          height: 60px;
          object-fit: contain;
        }

        .opt-icon {
          padding-left: 10px;
          color: var(--secondary-text-color);
          align-items: center;
          display: flex;
          gap: 8px;
          cursor: pointer;
          a {
            color: var(--secondary-text-color);
            align-items: center;
            display: flex;
          }
        }
      }
    }

    .email-info {

      border-bottom: 1px solid var(--light-border-color);
      margin-bottom: 20px;
      padding-bottom: 8px;
      @media (max-width: 1024px) {
        margin-bottom: 15px;
      }
      .date {
        color: var(--regular-text-color);
        margin-bottom: 6px;
      }

      .email-msg {
        max-width: 400px;
        width: fit-content;
        margin-bottom: 15px;
      }

      .send {
        display: flex;
        margin-bottom: 6px;

        .send-name {
          color: var(--regular-text-color);
          display: flex;
          flex-wrap: wrap;
        }

        .send-name-title {
          padding-right: 5px;
        }

        .add-contact-inline {
          margin-left: 8px;
          align-self: center;
          color: var(--label-3);
          cursor: pointer;

          &:hover {
            color: var(--blue);
          }
        }
      }

      .receive {
        margin-bottom: 6px;
        display: flex;
        .receive-email {
          max-width: 700px;
          word-break: break-word;
        }
        span:nth-child(2) {
          color: var(--regular-text-color);
        }
      }

      .send-source {
        white-space: nowrap;
        font-weight: bold;
        padding-right: 10px;
      }

      .source {
        white-space: nowrap;
        font-weight: bold;
        padding-right: 10px;
      }
    }
  }
}

.shadow-html::after  {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: var(--message-block-color); /* 半透明黑色蒙层 */
  pointer-events: none; /* 不影响点击 */
}

.email-text {
  font-family: inherit;
  white-space: pre-wrap;
  word-break: break-word;
  margin: 0;
}

.detail-body-skeleton {
  min-height: 360px;
  padding: 4px 0;
}

.detail-body-error {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 6px 0 12px;
  padding: 10px 12px;
  border: 1px solid var(--rd-line, #e7e9ee);
  border-radius: 10px;
  color: var(--rd-muted, #6b7280);
  font-size: 13px;

  button {
    border: 0;
    background: transparent;
    color: var(--rd-accent, #0e70df);
    font-weight: 600;
    cursor: pointer;
    padding: 0;
  }
}

.bottom-distance {
  margin-bottom: 30px;
}



.email-info { display:flex !important; gap:13px; align-items:flex-start; flex-wrap:wrap; }
.email-info-main { flex:1 1 280px; min-width:0; }
.reader-avatar { flex:0 0 48px; width:48px; height:48px; padding:2px; border-radius:50%; background:var(--rd-accent-weak); box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--rd-accent) 38%,transparent); }
.reader-avatar > span { width:100%; height:100%; display:grid; place-items:center; border-radius:50%; background:var(--rd-panel); color:var(--rd-accent); font-size:13px; font-weight:750; }
.reader-summary-btn { height:30px; padding:0 11px; border:1px solid var(--rd-line); border-radius:9px; background:var(--rd-panel); color:var(--rd-text); display:inline-flex; align-items:center; gap:5px; font-size:11px; font-weight:650; cursor:pointer; }
.reader-summary-btn:hover,.reader-summary-btn.active { background:var(--rd-accent-weak); border-color:var(--rd-accent); color:var(--rd-accent); }
.ai-summary-card { margin: 0 0 18px; padding: 14px 16px; border:1px solid color-mix(in srgb, var(--rd-accent) 28%, var(--rd-line)); border-radius:13px; background:linear-gradient(135deg, color-mix(in srgb, var(--rd-accent) 8%, var(--rd-panel)), var(--rd-panel)); }
.ai-summary-head { display:flex; align-items:center; gap:7px; color:var(--rd-accent); }
.ai-summary-head b { font-size:12px; color:var(--rd-text); }
.ai-summary-head span { font-size:10px; color:var(--rd-muted); }
.summary-refresh,.summary-close { margin-left:auto; border:0; background:transparent; color:var(--rd-muted); cursor:pointer; width:24px; height:24px; border-radius:7px; }
.summary-close { margin-left:2px; font-size:18px; }
.summary-refresh:hover,.summary-close:hover { background:var(--fill-quaternary); color:var(--rd-text); }
.ai-summary-text,.ai-summary-loading,.ai-summary-error { margin-top:8px; font-size:12px; line-height:1.75; color:var(--rd-muted); white-space:pre-wrap; }
.ai-summary-error { color:#d9534f; }
.sender-risk { margin: 0 0 14px; }
.otp-bar { display:flex; flex-wrap:wrap; align-items:center; gap:10px; margin:0 0 14px; }
.otp-chip,.otp-link { display:inline-flex; align-items:center; gap:6px; padding:6px 10px; border:1px solid var(--rd-line); border-radius:8px; background:var(--rd-panel); color:var(--rd-text); font-size:12px; cursor:pointer; text-decoration:none; }
.otp-chip:hover,.otp-link:hover { border-color:var(--rd-accent); color:var(--rd-accent); }
.calendar-card { display:flex; align-items:center; gap:10px; margin:0 0 14px; padding:10px 12px; border:1px solid var(--rd-line); border-radius:10px; background:var(--rd-panel); }
.calendar-main { display:grid; gap:2px; min-width:0; flex:1; }
.calendar-main strong { font-size:13px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.calendar-main small { font-size:11px; color:var(--rd-muted); }
.spinning { animation: spin 1s linear infinite; }

/* ---- 会话历史 ---- */
.thread-history-loading { margin: 0 0 14px; }
.thread-history {
  margin: 0 0 16px;
  border: 1px solid var(--rd-line);
  border-radius: 10px;
  background: var(--rd-panel);
  overflow: hidden;
}
.thread-history-head {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--rd-line);
  font-size: 11.5px;
  font-weight: 650;
  color: var(--rd-muted);
}
.thread-history-head b {
  margin-left: auto;
  padding: 1px 7px;
  border-radius: 9px;
  background: var(--rd-accent-weak);
  color: var(--rd-accent);
  font-size: 11px;
}
.thread-msg + .thread-msg { border-top: 1px solid var(--rd-line); }
.thread-msg-head {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 12px;
  border: 0;
  background: transparent;
  color: var(--rd-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.thread-msg-head:hover { background: var(--rd-panel-2, rgba(120, 128, 145, .06)); }
.thread-avatar {
  flex: 0 0 26px;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--rd-accent-weak);
  color: var(--rd-accent);
  font-size: 10px;
  font-weight: 750;
}
.thread-meta { flex: 1 1 auto; min-width: 0; display: grid; gap: 1px; }
.thread-name { font-size: 12px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.thread-snippet { font-size: 11px; color: var(--rd-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.thread-time { flex: 0 0 auto; font-size: 10.5px; color: var(--rd-faint); }
.thread-msg.expanded .thread-msg-head { background: var(--rd-accent-weak); }
.thread-body {
  padding: 10px 12px 14px 48px;
  border-top: 1px dashed var(--rd-line);
}
.thread-body-loading { padding: 4px 0; }
.thread-shadow { display: block; }
.thread-text { font-size: 13px; }
@media (max-width: 640px) {
  .thread-body { padding-left: 12px; }
  .thread-time { display: none; }
}
</style>
