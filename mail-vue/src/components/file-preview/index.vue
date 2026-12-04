<template>
  <el-dialog
      :model-value="modelValue"
      :title="file?.filename || t('filePreviewTitle')"
      width="min(1000px, 94vw)"
      class="att-preview-dialog"
      destroy-on-close
      append-to-body
      @update:model-value="onVisibleChange">
    <div ref="shellRef" class="att-preview-shell">
      <div class="att-preview-head">
        <span>{{ file?.filename || '' }}</span>
        <a v-if="file?.url" class="fp-head-action" :href="file.url" @click.prevent="download">{{ t('filePreviewDownload') }}</a>
        <el-tooltip :content="fullscreen ? t('filePreviewExitFullscreen') : t('filePreviewFullscreen')" placement="bottom">
          <button type="button" class="att-preview-expand"
                  :aria-label="fullscreen ? t('filePreviewExitFullscreen') : t('filePreviewFullscreen')"
                  @click="toggleFullscreen">
            <Icon :icon="fullscreen ? 'mdi:fullscreen-exit' : 'mdi:fullscreen'" width="22" height="22"/>
          </button>
        </el-tooltip>
      </div>

      <div v-if="kind === 'image'" class="fp-image-wrap">
        <img class="fp-image" :src="file?.url" :alt="file?.filename || t('filePreviewTitle')"/>
      </div>

      <div v-else-if="kind === 'csv'" class="att-csv-wrap">
        <div v-if="csvLoading" class="att-preview-note">{{ t('filePreviewReadingCsv') }}</div>
        <div v-else-if="csvError" class="att-preview-note error">{{ csvError }}</div>
        <table v-else class="att-csv-table">
          <tbody>
            <tr v-for="(row, ri) in csvRows" :key="ri">
              <td v-for="(cell, ci) in row" :key="ci">{{ cell }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-else-if="kind === 'markdown'" class="att-md-wrap">
        <div v-if="mdLoading" class="att-preview-note">{{ t('filePreviewReadingMarkdown') }}</div>
        <div v-else-if="mdError" class="att-preview-note error">{{ mdError }}</div>
        <article v-else class="att-md" v-html="mdHtml"></article>
      </div>

      <div v-else-if="kind === 'iframe' || kind === 'office'" ref="frameWrapRef" class="att-frame-wrap">
        <div v-if="officeLoading" class="att-preview-note">{{ t('filePreviewLoadingOnline') }}</div>
        <iframe
            v-if="url"
            :src="url"
            class="att-preview-frame"
            :style="kind === 'office' ? officeFrameStyle : undefined"
            :sandbox="kind === 'iframe' && !url.startsWith('https://view.officeapps.live.com') ? 'allow-scripts allow-forms allow-popups' : undefined"
            :title="file?.filename || t('filePreviewTitle')"
            @load="officeLoading = false"/>
      </div>

      <div v-else class="fp-empty">
        <p>{{ t('filePreviewUnsupported') }}</p>
        <el-button v-if="file?.url" type="primary" plain @click="download">{{ t('filePreviewDownloadToView') }}</el-button>
      </div>
    </div>
  </el-dialog>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Icon } from '@iconify/vue'
import { ElMessageBox } from 'element-plus'
import { useI18n } from 'vue-i18n'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { getExtName, previewKind } from '@/utils/file-utils.js'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  file: { type: Object, default: null }
})
const emit = defineEmits(['update:modelValue'])
const { t, locale } = useI18n()

// 每个部署方自己配 OnlyOffice 页面；没配就走 Office Online（打开前需要用户确认外发文件地址）
const onlyOfficeUrl = import.meta.env.VITE_ONLYOFFICE_URL || ''

const kind = ref('')
const url = ref('')
const csvRows = ref([])
const csvLoading = ref(false)
const csvError = ref('')
const mdHtml = ref('')
const mdLoading = ref(false)
const mdError = ref('')
const officeLoading = ref(false)
const fullscreen = ref(false)
const shellRef = ref(null)
const frameWrapRef = ref(null)
const officeFitScale = ref(0.8)
let officeResizeObserver = null

const OFFICE_VIEWPORT = { width: 1280, height: 1600 }
const officeFrameStyle = computed(() => {
  if (fullscreen.value) {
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

function absoluteUrl(raw) {
  if (!raw) return ''
  return raw.startsWith('/') ? `${location.origin}${raw}` : raw
}

// 预览用 URL：带 preview=1 让 Worker 把 Content-Disposition 改成 inline，
// 否则 Chrome 会把 iframe 里的响应当成下载。
function previewUrl(raw) {
  const base = absoluteUrl(raw)
  try {
    const parsed = new URL(base)
    parsed.searchParams.set('preview', '1')
    return parsed.toString()
  } catch (e) {
    return base
  }
}

function fitOfficeFrame() {
  const el = frameWrapRef.value
  if (!el) return
  const w = el.clientWidth || 0
  const h = el.clientHeight || 0
  if (!w || !h) return
  officeFitScale.value = Math.min(w / OFFICE_VIEWPORT.width, h / OFFICE_VIEWPORT.height, 1)
}

function observeOfficeFrame() {
  officeResizeObserver?.disconnect()
  if (typeof ResizeObserver === 'undefined' || !frameWrapRef.value) return
  officeResizeObserver = new ResizeObserver(() => fitOfficeFrame())
  officeResizeObserver.observe(frameWrapRef.value)
  fitOfficeFrame()
}

function resetState() {
  kind.value = ''
  url.value = ''
  csvRows.value = []
  csvLoading.value = false
  csvError.value = ''
  mdHtml.value = ''
  mdLoading.value = false
  mdError.value = ''
  officeLoading.value = false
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

function openOnlyOffice(file) {
  const ext = getExtName(file.filename)
  const documentType = ['xls', 'xlsx', 'ods'].includes(ext) ? 'cell'
    : ['ppt', 'pptx', 'odp'].includes(ext) ? 'slide' : 'word'
  const config = {
    document: {
      url: absoluteUrl(file.url),
      title: file.filename,
      fileType: ext,
      key: `cabinet-${file.source || 'file'}-${file.fileId || file.attId || 0}-${ext}`,
      permissions: { edit: false, download: true, print: true }
    },
    documentType,
    editorConfig: { mode: 'view', lang: String(locale.value).startsWith('zh') ? 'zh' : 'en' },
    width: '100%',
    height: '100%'
  }
  kind.value = 'office'
  officeLoading.value = true
  url.value = `${onlyOfficeUrl}?docConfig=${encodeURIComponent(JSON.stringify(config))}`
  nextTick(observeOfficeFrame)
}

function openMicrosoftOffice(file) {
  kind.value = 'office'
  officeLoading.value = false
  url.value = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(absoluteUrl(file.url))}`
}

async function openOffice(file) {
  if (onlyOfficeUrl) return openOnlyOffice(file)
  try {
    await ElMessageBox.confirm(
      t('officePreviewConfirmText'),
      t('officePreviewConfirmTitle'),
      { confirmButtonText: t('officePreviewConfirmOk'), cancelButtonText: t('officePreviewConfirmCancel'), type: 'warning' }
    )
  } catch {
    resetState()
    return
  }
  openMicrosoftOffice(file)
}

function openFile(file) {
  resetState()
  if (!file) return
  kind.value = previewKind(file.filename)
  if (!kind.value) return
  if (!file.url) {
    kind.value = ''
    return
  }
  if (kind.value === 'iframe') {
    url.value = previewUrl(file.url)
    return
  }
  if (kind.value === 'csv') {
    csvLoading.value = true
    fetch(absoluteUrl(file.url))
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text() })
      .then(text => { csvRows.value = parseCsv(text) })
      .catch(e => { csvError.value = t('filePreviewCsvFailed', { msg: e.message }) })
      .finally(() => { csvLoading.value = false })
    return
  }
  if (kind.value === 'markdown') {
    mdLoading.value = true
    fetch(absoluteUrl(file.url))
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text() })
      .then(text => { mdHtml.value = DOMPurify.sanitize(marked.parse(text)) })
      .catch(e => { mdError.value = t('filePreviewMarkdownFailed', { msg: e.message }) })
      .finally(() => { mdLoading.value = false })
    return
  }
  if (kind.value === 'office') {
    openOffice(file)
  }
}

function download() {
  if (!props.file?.url) return
  const a = document.createElement('a')
  a.href = props.file.url
  a.download = props.file.filename || 'download'
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

async function toggleFullscreen() {
  const el = shellRef.value
  if (!document.fullscreenElement) {
    try {
      if (el?.requestFullscreen) {
        await el.requestFullscreen()
        fullscreen.value = true
        return
      }
    } catch (e) {
      // 浏览器不支持时退化为样式放大
    }
    fullscreen.value = true
  } else {
    await document.exitFullscreen().catch(() => {})
    fullscreen.value = false
  }
}

function onFullscreenChange() {
  if (!document.fullscreenElement) fullscreen.value = false
  nextTick(() => {
    fitOfficeFrame()
    observeOfficeFrame()
  })
}

function onVisibleChange(visible) {
  if (!visible) {
    fullscreen.value = false
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  }
  emit('update:modelValue', visible)
}

watch(() => props.modelValue, (visible) => {
  if (visible) {
    openFile(props.file)
    nextTick(observeOfficeFrame)
  }
})

watch(() => props.file, (file) => {
  if (props.modelValue) openFile(file)
})

onMounted(() => {
  document.addEventListener('fullscreenchange', onFullscreenChange)
})

onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  officeResizeObserver?.disconnect()
})
</script>

<style scoped>
.fp-head-action {
  padding: 4px 10px;
  border-radius: 8px;
  color: var(--rd-accent, #0e70df);
  font-size: 12.5px;
  text-decoration: none;
}
.fp-head-action:hover {
  background: var(--rd-panel-2, #f5f7fb);
}
.fp-image-wrap {
  flex: 1;
  min-height: 0;
  overflow: auto;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 12px;
  background: var(--rd-panel-2, #f5f7fb);
}
.fp-image {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  background: #fff;
}
.fp-empty {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--rd-muted, #6b7280);
  font-size: 13px;
}
.fp-empty p {
  margin: 0;
}
</style>
