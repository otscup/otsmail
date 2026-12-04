<template>
  <div class="files-page">
    <div class="files-head">
      <div class="files-title">
        <Icon icon="mdi:folder-multiple-outline" width="24" height="24"/>
        <div>
          <h2>{{ $t('fileCabinet') }}</h2>
          <p>{{ $t('fileCabinetDesc') }}</p>
        </div>
      </div>
      <div class="files-actions">
        <el-button plain @click="openDrive">
          <Icon icon="mdi:google-drive" width="16" height="16"/>&nbsp;{{ $t('driveBackup') }}
        </el-button>
        <el-button :loading="sharesLoading" plain @click="openSharesDrawer">
          <Icon icon="mdi:share-variant-outline" width="16" height="16"/>&nbsp;{{ $t('shareMyShares') }}
        </el-button>
        <el-button type="primary" :loading="uploading" @click="pickFile">
          <Icon icon="mdi:upload" width="16" height="16"/>&nbsp;{{ uploading ? $t('shareUploading') : $t('shareFileUpload') }}
        </el-button>
        <input ref="fileInput" type="file" multiple class="file-input" @change="onFilesPicked"/>
      </div>
    </div>

    <div class="files-toolbar">
      <el-select v-model="filters.source" class="toolbar-select" @change="reload">
        <el-option :label="$t('shareAll')" value=""/>
        <el-option :label="$t('shareSourceEmail')" value="email"/>
        <el-option :label="$t('shareSourceUpload')" value="upload"/>
      </el-select>
      <el-select v-model="filters.type" class="toolbar-select" @change="reload">
        <el-option :label="$t('shareAll')" value=""/>
        <el-option :label="$t('shareTypeImage')" value="image"/>
        <el-option :label="$t('shareTypePdf')" value="pdf"/>
        <el-option :label="$t('shareTypeDoc')" value="doc"/>
        <el-option :label="$t('shareTypeSheet')" value="sheet"/>
        <el-option :label="$t('shareTypeSlide')" value="slide"/>
        <el-option :label="$t('shareTypeArchive')" value="archive"/>
        <el-option :label="$t('shareTypeOther')" value="other"/>
      </el-select>
      <el-input v-model="filters.keyword" class="toolbar-search" :placeholder="$t('shareSearchFile')" clearable
                @keyup.enter="reload" @clear="reload">
        <template #prefix><Icon icon="mdi:magnify" width="16" height="16"/></template>
      </el-input>
      <el-button class="toolbar-refresh" plain @click="reload">{{ $t('refresh') }}</el-button>
    </div>

    <div v-loading="loading" class="files-list">
      <div v-for="(row, idx) in files" :key="`${row.source}-${row.fileId || row.attId || idx}`" class="file-row"
           @click="openPreview(row)">
        <div class="file-icon-box">
          <Icon v-bind="getIconByName(row.filename)" width="22" height="22"/>
        </div>
        <div class="file-body">
          <div class="file-line">
            <button type="button" class="file-name" :title="row.filename">{{ row.filename }}</button>
            <el-tag class="file-status" size="small" round
                    :type="row.activeShareCount > 0 ? 'success' : 'info'" effect="plain">
              {{ row.activeShareCount > 0 ? $t('shareActive') : $t('shareInactive') }}
            </el-tag>
          </div>
          <div class="file-meta">
            <span class="file-source" :class="row.source === 'email' ? 'is-email' : 'is-upload'"
                  :title="row.source === 'email' ? (row.subject || $t('shareNoSubject')) : $t('shareSourceUpload')">
              <Icon :icon="row.source === 'email' ? 'mdi:email-outline' : 'mdi:cloud-upload-outline'"
                    width="14" height="14"/>
              <span v-if="row.source === 'email'">{{ $t('shareFromEmail', { subject: row.subject || $t('shareNoSubject') }) }}</span>
              <span v-else>{{ $t('shareSourceUpload') }}</span>
            </span>
            <span class="file-sep">·</span>
            <span class="file-type">{{ fileTypeLabel(row.type) }}</span>
          </div>
          <div class="file-stats">
            <span>{{ formatBytes(row.size) }}</span>
            <span class="file-sep">·</span>
            <span>{{ row.createTime }}</span>
            <span class="file-sep">·</span>
            <span>{{ $t('shareViews') }} {{ row.viewCount }}</span>
            <span class="file-sep">·</span>
            <span>{{ $t('shareDownloads') }} {{ row.downloadCount }}</span>
          </div>
        </div>
        <div class="file-ops" @click.stop>
          <el-dropdown trigger="click" popper-class="files-more-menu"
                       @command="cmd => onRowCommand(cmd, row)">
            <button type="button" class="file-more-btn" :title="$t('shareMore')" :aria-label="$t('shareMore')">
              <Icon icon="mdi:dots-horizontal" width="20" height="20"/>
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="preview">
                  <Icon icon="mdi:file-eye-outline" width="16" height="16"/>&nbsp;{{ $t('preview') }}
                </el-dropdown-item>
                <el-dropdown-item command="share">
                  <Icon icon="mdi:share-variant-outline" width="16" height="16"/>&nbsp;{{ $t('shareFile') }}
                </el-dropdown-item>
                <el-dropdown-item command="download">
                  <Icon icon="mdi:download-outline" width="16" height="16"/>&nbsp;{{ $t('shareDownload') }}
                </el-dropdown-item>
                <el-dropdown-item v-if="row.source === 'email'" command="email">
                  <Icon icon="mdi:email-outline" width="16" height="16"/>&nbsp;{{ $t('shareViewEmail') }}
                </el-dropdown-item>
                <el-dropdown-item divided command="delete" class="is-danger">
                  <Icon icon="mdi:delete-outline" width="16" height="16"/>&nbsp;{{ $t('shareDelete') }}
                </el-dropdown-item>
                <el-dropdown-item command="delete-original" class="is-danger is-danger-strong">
                  <Icon icon="mdi:delete-forever-outline" width="16" height="16"/>&nbsp;{{ $t('shareDeleteWithOriginal') }}
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </div>
      <div v-if="!loading && !files.length" class="files-empty">
        <Icon icon="mdi:folder-open-outline" width="34" height="34"/>
        <p>{{ $t('fileCabinetEmpty') }}</p>
      </div>
    </div>

    <div class="files-footer">
      <span class="files-total">{{ $t('shareTotalFiles', { total }) }}</span>
      <el-pagination v-model:current-page="page" :page-size="size" :total="total"
                     layout="prev, pager, next" background @current-change="loadFiles"/>
    </div>

    <el-drawer v-model="sharesVisible" :title="$t('shareMyShares')" size="min(760px, 96vw)">
      <el-table :data="shares" v-loading="sharesLoading" empty-text=" ">
        <el-table-column :label="$t('shareTarget')" min-width="200">
          <template #default="{ row }">
            <div class="share-row-title">{{ row.title || $t('shareNoSubject') }}</div>
            <div class="share-row-sub">{{ shareKindLabel(row.kind) }}</div>
          </template>
        </el-table-column>
        <el-table-column :label="$t('shareAccess')" min-width="200">
          <template #default="{ row }">
            <div v-if="row.code" class="share-row-code">{{ $t('shareCode') }}：<b>{{ row.code }}</b></div>
            <div v-else class="share-row-sub">{{ $t('shareModeLink') }}</div>
            <div class="share-row-sub" v-if="row.hasPassword">{{ $t('shareHasPassword') }}</div>
            <div class="share-row-sub">{{ row.allowDownload ? $t('shareAllowDownload') : $t('shareOnlyView') }}</div>
          </template>
        </el-table-column>
        <el-table-column :label="$t('shareStatus')" width="130">
          <template #default="{ row }">
            <el-tag v-if="row.active === false" size="small" type="info">{{ $t('shareExpired') }}</el-tag>
            <el-tag v-else size="small" type="success">{{ $t('shareActive') }}</el-tag>
            <div class="share-row-sub">{{ row.expireTime || $t('shareExpireNever') }}</div>
            <div class="share-row-sub" v-if="row.viewLimit">{{ $t('shareViewLimitValue', {n: row.viewLimit}) }}</div>
            <div class="share-row-sub" v-if="row.downloadLimit">{{ $t('shareDownloadLimitValue', {n: row.downloadLimit}) }}</div>
          </template>
        </el-table-column>
        <el-table-column :label="$t('shareStats')" width="120">
          <template #default="{ row }">
            <div class="share-row-sub">{{ $t('shareViews') }} {{ row.viewCount }}</div>
            <div class="share-row-sub">{{ $t('shareDownloads') }} {{ row.downloadCount }}</div>
          </template>
        </el-table-column>
        <el-table-column :label="$t('shareActions')" width="180" align="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="copy(row.url)">{{ $t('shareCopyLink') }}</el-button>
            <el-button link type="primary" @click="openUrl(row.url)">{{ $t('shareOpen') }}</el-button>
            <el-button v-if="row.status === 1" link type="danger" @click="revoke(row)">{{ $t('shareRevoke') }}</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-drawer>

    <ShareDialog v-model="shareVisible" :target="shareTarget" @created="onShareCreated"/>

    <FilePreview v-model="previewVisible" :file="previewFile"/>

    <el-dialog v-model="deleteVisible" :title="$t('shareDelete')" width="480px">
      <div class="delete-body">
        <p class="delete-name">{{ deleteTarget?.filename }}</p>
        <el-checkbox v-model="deleteOriginal">{{ $t('fileDeleteOriginal') }}</el-checkbox>
        <p class="delete-warn">
          {{ deleteTarget?.source === 'email' ? $t('fileDeleteEmailHint') : $t('fileDeleteUploadHint') }}
        </p>
      </div>
      <template #footer>
        <el-button @click="deleteVisible = false">{{ $t('cancel') }}</el-button>
        <el-button type="danger" :loading="deleting" @click="confirmDelete">{{ $t('confirm') }}</el-button>
      </template>
    </el-dialog>

    <el-drawer v-model="driveVisible" :title="$t('driveBackup')" size="min(520px, 96vw)">
      <div v-loading="driveLoading" class="drive-panel">
        <template v-if="driveStatus">
          <el-alert v-if="!driveStatus.configured" :title="$t('driveNotConfigured')" type="warning" :closable="false"/>

          <template v-else-if="!driveStatus.connected">
            <p class="drive-text">{{ $t('driveConnectHint') }}</p>
            <el-button type="primary" @click="connectDrive">{{ $t('driveConnect') }}</el-button>
          </template>

          <template v-else>
            <div class="drive-account">
              <Icon icon="mdi:google-drive" width="30" height="30"/>
              <div>
                <div class="drive-email">{{ driveStatus.email || 'Google Drive' }}</div>
                <div class="drive-sub">{{ $t('driveConnected') }}</div>
              </div>
            </div>

            <div class="drive-stats">
              <div><b>{{ driveStatus.stats.successCount }}</b><span>{{ $t('driveBackedUp') }}</span></div>
              <div><b>{{ formatBytes(driveStatus.stats.totalBytes) }}</b><span>{{ $t('driveUsage') }}</span></div>
              <div><b>{{ driveStatus.stats.failedCount }}</b><span>{{ $t('driveFailed') }}</span></div>
              <div><b>{{ driveStatus.remaining }}</b><span>{{ $t('driveRemaining') }}</span></div>
            </div>

            <div class="drive-form">
              <span>{{ $t('driveOlderThan') }}</span>
              <el-input-number v-model="driveDays" :min="0" :max="3650" size="small"/>
              <span>{{ $t('driveDays') }}</span>
              <el-button type="primary" :loading="driveBusy" @click="backupOld">{{ $t('driveBackupOld') }}</el-button>
            </div>

            <div class="drive-actions">
              <el-button v-if="driveStatus.stats.failedCount" plain :loading="driveBusy" @click="retryFailed">
                {{ $t('driveRetry') }}
              </el-button>
              <el-button link type="danger" @click="disconnectDrive">{{ $t('driveDisconnect') }}</el-button>
            </div>

            <p v-if="driveStatus.lastError" class="drive-error">{{ driveStatus.lastError }}</p>
          </template>
        </template>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Icon } from '@iconify/vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useI18n } from 'vue-i18n'
import ShareDialog from '@/components/share-dialog/index.vue'
import FilePreview from '@/components/file-preview/index.vue'
import { fileList, uploadFile, deleteFile, deleteAttachment, shareList, revokeShare } from '@/request/share.js'
import { driveStatus as fetchDriveStatus, driveAuthUrl, driveBackupOld, driveRetry, driveDisconnect } from '@/request/drive.js'
import { formatBytes, fileToBase64, previewKind } from '@/utils/file-utils.js'
import { getIconByName } from '@/utils/icon-utils.js'

const { t } = useI18n()
const router = useRouter()
const route = useRoute()

const files = ref([])
const total = ref(0)
const page = ref(1)
const size = 30
const loading = ref(false)
const uploading = ref(false)
const fileInput = ref(null)
const filters = reactive({ source: '', type: '', keyword: '' })

const shareVisible = ref(false)
const shareTarget = ref(null)

// 点击文件行/文件名预览（与邮件详情页共用同一套内联 / Office 预览能力）
const previewVisible = ref(false)
const previewFile = ref(null)

const sharesVisible = ref(false)
const shares = ref([])
const sharesLoading = ref(false)

// 文件柜删除：默认只移除引用，勾选后才回收 R2 对象
const deleteVisible = ref(false)
const deleteTarget = ref(null)
const deleteOriginal = ref(false)
const deleting = ref(false)

// Google Drive 归档/备份
const driveVisible = ref(false)
const driveLoading = ref(false)
const driveBusy = ref(false)
const driveStatus = ref(null)
const driveDays = ref(30)

const TYPE_LABELS = {
  image: 'shareTypeImage',
  pdf: 'shareTypePdf',
  doc: 'shareTypeDoc',
  sheet: 'shareTypeSheet',
  slide: 'shareTypeSlide',
  archive: 'shareTypeArchive',
  other: 'shareTypeOther'
}

function fileTypeLabel(type) {
  return t(TYPE_LABELS[type] || TYPE_LABELS.other)
}

function shareKindLabel(kind) {
  if (Number(kind) === 0) return t('shareKindEmail')
  if (Number(kind) === 1) return t('shareKindAttachment')
  return t('shareKindFile')
}

async function loadFiles() {
  loading.value = true
  try {
    const data = await fileList({
      ...filters,
      page: page.value,
      size
    })
    files.value = data?.list || []
    total.value = Number(data?.total || 0)
  } catch {
    files.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}

function reload() {
  page.value = 1
  loadFiles()
}

async function loadShares() {
  sharesLoading.value = true
  try {
    shares.value = await shareList() || []
  } catch {
    shares.value = []
  } finally {
    sharesLoading.value = false
  }
}

async function openSharesDrawer() {
  sharesVisible.value = true
  await loadShares()
}

function onShareCreated() {
  loadFiles()
  loadShares()
}

function pickFile() {
  fileInput.value?.click()
}

async function onFilesPicked(event) {
  const picked = Array.from(event.target.files || [])
  event.target.value = ''
  if (!picked.length) return
  uploading.value = true
  let success = 0
  try {
    for (const file of picked) {
      if (file.size > 25 * 1024 * 1024) {
        ElMessage({ message: t('shareFileTooLarge', { name: file.name }), type: 'warning', plain: true })
        continue
      }
      const content = await fileToBase64(file)
      await uploadFile({
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        content
      })
      success++
    }
    if (success) {
      ElMessage({ message: t('shareUploadSuccess'), type: 'success', plain: true })
      reload()
    }
  } catch (e) {
    ElMessage({ message: e?.message || t('operationFailed'), type: 'error', plain: true })
  } finally {
    uploading.value = false
  }
}

function openShare(row) {
  if (row.source === 'email') {
    // 邮件附件按单一附件分享，需要 attId；文件柜列表两种来源都带了对应 id
    shareTarget.value = {
      kind: 1,
      emailId: row.emailId,
      attId: row.attId,
      title: row.filename
    }
  } else {
    shareTarget.value = {
      kind: 2,
      fileId: row.fileId,
      title: row.filename
    }
  }
  shareVisible.value = true
}

function download(row) {
  if (!row?.url) return
  const a = document.createElement('a')
  a.href = row.url
  a.download = row.filename || 'download'
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

function openPreview(row) {
  if (!row) return
  if (!previewKind(row.filename)) {
    ElMessage({ message: t('filePreviewUnsupportedTip'), type: 'warning', plain: true })
    return
  }
  previewFile.value = { ...row }
  previewVisible.value = true
}

function openEmail(row) {
  if (!row?.emailId) return
  router.push({name: 'email', query: {emailId: row.emailId}})
}

function onRowCommand(cmd, row) {
  if (cmd === 'preview') openPreview(row)
  else if (cmd === 'share') openShare(row)
  else if (cmd === 'download') download(row)
  else if (cmd === 'email') openEmail(row)
  else if (cmd === 'delete') openDelete(row, false)
  else if (cmd === 'delete-original') openDelete(row, true)
}

function openDelete(row, withOriginal = false) {
  deleteTarget.value = row
  deleteOriginal.value = withOriginal
  deleteVisible.value = true
}

async function confirmDelete() {
  const row = deleteTarget.value
  if (!row) return
  deleting.value = true
  try {
    if (row.source === 'email') {
      await deleteAttachment(row.attId, deleteOriginal.value)
    } else {
      await deleteFile(row.fileId, deleteOriginal.value)
    }
    ElMessage({ message: t('shareDeleted'), type: 'success', plain: true })
    deleteVisible.value = false
    loadFiles()
    if (driveVisible.value) loadDriveStatus()
  } catch (e) {
    // 409：同一份内容仍被其它邮件/文件柜条目引用，后端会返回具体数量
    ElMessage({ message: e?.message || t('operationFailed'), type: 'error', plain: true, duration: 6000 })
  } finally {
    deleting.value = false
  }
}

async function loadDriveStatus() {
  driveLoading.value = true
  try {
    driveStatus.value = await fetchDriveStatus()
  } catch (e) {
    ElMessage({ message: e?.message || t('operationFailed'), type: 'error', plain: true })
  } finally {
    driveLoading.value = false
  }
}

function openDrive() {
  driveVisible.value = true
  loadDriveStatus()
}

async function connectDrive() {
  try {
    const data = await driveAuthUrl()
    if (data?.url) window.location.href = data.url
  } catch (e) {
    ElMessage({ message: e?.message || t('operationFailed'), type: 'error', plain: true })
  }
}

async function backupOld() {
  driveBusy.value = true
  try {
    const data = await driveBackupOld({ olderThanDays: driveDays.value, limit: 5 })
    const ok = data?.processed || 0
    const failed = (data?.results || []).filter(item => !item.ok).length
    ElMessage({
      message: failed ? t('driveBackupPartial', { ok, failed }) : t('driveBackupDone', { ok }),
      type: failed ? 'warning' : 'success',
      plain: true
    })
    driveStatus.value = { ...driveStatus.value, stats: data?.stats, remaining: data?.remaining }
    loadFiles()
  } catch (e) {
    ElMessage({ message: e?.message || t('operationFailed'), type: 'error', plain: true, duration: 6000 })
  } finally {
    driveBusy.value = false
  }
}

async function retryFailed() {
  driveBusy.value = true
  try {
    const data = await driveRetry()
    const ok = data?.processed || 0
    ElMessage({ message: t('driveRetryDone', { ok }), type: 'success', plain: true })
    driveStatus.value = { ...driveStatus.value, stats: data?.stats, remaining: data?.remaining }
  } catch (e) {
    ElMessage({ message: e?.message || t('operationFailed'), type: 'error', plain: true, duration: 6000 })
  } finally {
    driveBusy.value = false
  }
}

async function disconnectDrive() {
  try {
    await ElMessageBox.confirm(t('driveDisconnectConfirm'), t('driveDisconnect'), {
      type: 'warning',
      confirmButtonText: t('confirm'),
      cancelButtonText: t('cancel')
    })
  } catch {
    return
  }
  try {
    await driveDisconnect()
    ElMessage({ message: t('driveDisconnected'), type: 'success', plain: true })
    loadDriveStatus()
  } catch (e) {
    ElMessage({ message: e?.message || t('operationFailed'), type: 'error', plain: true })
  }
}

async function revoke(row) {
  try {
    await ElMessageBox.confirm(t('shareRevokeConfirm'), t('shareRevoke'), {
      type: 'warning',
      confirmButtonText: t('confirm'),
      cancelButtonText: t('cancel')
    })
  } catch {
    return
  }
  try {
    await revokeShare(row.shareId)
    ElMessage({ message: t('shareRevoked'), type: 'success', plain: true })
    loadShares()
    loadFiles()
  } catch (e) {
    ElMessage({ message: e?.message || t('operationFailed'), type: 'error', plain: true })
  }
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(String(text || ''))
  } catch {
    const input = document.createElement('textarea')
    input.value = String(text || '')
    document.body.appendChild(input)
    input.select()
    document.execCommand('copy')
    input.remove()
  }
  ElMessage({ message: t('shareCopied'), type: 'success', plain: true })
}

function openUrl(url) {
  if (url) window.open(url, '_blank', 'noopener,noreferrer')
}

onMounted(() => {
  loadFiles()
  if (route.query.drive === 'connected') {
    ElMessage({ message: t('driveConnectedToast'), type: 'success', plain: true })
    router.replace({ path: route.path })
    openDrive()
  }
})
</script>

<style scoped>
.files-page {
  height: 100%;
  padding: 20px 22px 26px;
  overflow: auto;
  background: var(--rd-bg, #f6f7f9);
}
.files-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}
.files-title {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  color: var(--rd-text, #1c1f23);
}
.files-title h2 {
  margin: 0;
  font-size: 20px;
  line-height: 1.3;
}
.files-title p {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--rd-muted, #6b7280);
}
.files-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.file-input {
  display: none;
}
.files-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 12px;
  margin-bottom: 12px;
  border: 1px solid var(--rd-line, #e7e9ee);
  border-radius: 12px;
  background: var(--rd-panel, #fff);
}
.toolbar-select {
  width: 130px;
}
.toolbar-search {
  width: 220px;
}
.files-list {
  border: 1px solid var(--rd-line, #e7e9ee);
  border-radius: 12px;
  overflow: hidden;
  background: var(--rd-panel, #fff);
  min-height: 120px;
}
/* 全局 ios-overrides 把加载遮罩固定为 30% 黑，这里改回与卡片一致的背景 */
.files-page :deep(.el-loading-mask) {
  background: var(--rd-panel, #fff) !important;
}
.file-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 14px 16px;
  border-top: 1px solid var(--rd-line, #e7e9ee);
  transition: background .15s ease;
  cursor: pointer;
}
.file-row:first-child {
  border-top: 0;
}
.file-row:hover {
  background: var(--rd-panel-2, #f7f9fd);
}
.file-icon-box {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 42px;
  height: 42px;
  border-radius: 11px;
  background: var(--rd-accent-weak, rgba(10, 132, 255, .09));
  color: var(--rd-accent, #0a84ff);
}
.file-body {
  flex: 1 1 auto;
  min-width: 0;
}
.file-line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.file-name {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  text-align: left;
  color: var(--rd-text, #111827);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  cursor: pointer;
}
.file-name:focus-visible {
  outline: 2px solid var(--rd-accent, #0a84ff);
  outline-offset: 2px;
  border-radius: 4px;
}
.file-row:hover .file-name {
  color: var(--rd-accent, #0a84ff);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.file-status {
  flex: 0 0 auto;
}
.file-meta,
.file-stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  margin-top: 5px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--rd-muted, #5f6f86);
}
.file-stats {
  margin-top: 2px;
  color: var(--rd-faint, #8b98aa);
}
.file-source {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.file-source > span {
  overflow: hidden;
  text-overflow: ellipsis;
}
.file-source.is-email {
  color: var(--rd-muted, #5f6f86);
}
.file-source.is-upload {
  color: var(--rd-accent, #0a84ff);
}
.file-sep {
  color: var(--rd-faint, #8b98aa);
}
.file-ops {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
}
.file-more-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--rd-muted, #5f6f86);
  cursor: pointer;
  transition: background .15s ease, color .15s ease;
}
.file-more-btn:hover,
.file-more-btn:focus-visible {
  background: var(--rd-accent-weak, rgba(10, 132, 255, .09));
  color: var(--rd-accent, #0a84ff);
  outline: none;
}
.files-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 46px 16px;
  color: var(--rd-faint, #8b98aa);
}
.files-empty p {
  margin: 0;
  font-size: 13px;
}
.files-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 14px;
}
.files-total {
  font-size: 12px;
  color: var(--rd-muted, #6b7280);
}
.share-row-title {
  font-weight: 600;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.share-row-sub {
  margin-top: 2px;
  font-size: 11px;
  color: var(--rd-muted, #6b7280);
}
.share-row-code b {
  color: var(--rd-accent, #0e70df);
  letter-spacing: 1px;
}
.delete-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.delete-name {
  margin: 0;
  font-weight: 600;
  word-break: break-all;
}
.delete-warn {
  margin: 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: #fff7e6;
  color: #8a5a00;
  font-size: 12px;
  line-height: 1.6;
}
.drive-panel {
  min-height: 160px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.drive-text {
  margin: 0;
  color: var(--rd-muted, #6b7280);
  line-height: 1.7;
}
.drive-account {
  display: flex;
  align-items: center;
  gap: 12px;
  color: var(--rd-accent, #0e70df);
}
.drive-email {
  font-weight: 600;
  color: var(--rd-text, #111827);
  word-break: break-all;
}
.drive-sub {
  margin-top: 2px;
  font-size: 12px;
  color: var(--rd-muted, #6b7280);
}
.drive-stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.drive-stats > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 12px;
  border: 1px solid var(--rd-line, #e7e9ee);
  border-radius: 10px;
  background: var(--rd-panel, #fff);
}
.drive-stats b {
  font-size: 18px;
}
.drive-stats span {
  font-size: 12px;
  color: var(--rd-muted, #6b7280);
}
.drive-form {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 13px;
}
.drive-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.drive-error {
  margin: 0;
  font-size: 12px;
  color: #c0392b;
  word-break: break-all;
}
.files-actions .el-button + .el-button {
  margin-left: 0;
}
@media (max-width: 767px) {
  .files-page { padding: 12px; }
  .files-head { flex-direction: column; gap: 10px; margin-bottom: 12px; }
  .files-title h2 { font-size: 18px; }
  .files-actions { width: 100%; flex-wrap: wrap; }
  .files-actions .el-button {
    flex: 1 1 calc(50% - 4px);
    min-width: 0;
    margin-left: 0 !important;
  }
  .files-actions .el-button:nth-child(3) { flex-basis: 100%; }
  .files-toolbar { padding: 10px; }
  .toolbar-select { flex: 1 1 calc(50% - 4px); width: auto; min-width: 0; }
  .toolbar-search { flex: 1 1 100%; width: 100%; }
  .toolbar-refresh { flex: 1 1 100%; margin-left: 0; }
  .file-row { padding: 12px; gap: 10px; }
  .file-icon-box { width: 36px; height: 36px; border-radius: 10px; }
  .file-name { font-size: 13.5px; }
  .file-meta, .file-stats { font-size: 11.5px; }
}
</style>

<style>
.files-more-menu .el-dropdown-menu__item.is-danger {
  color: var(--el-color-danger, #d92d20) !important;
}
.files-more-menu .el-dropdown-menu__item.is-danger:hover,
.files-more-menu .el-dropdown-menu__item.is-danger:focus {
  background: var(--el-color-danger-light-9, rgba(245, 108, 108, .12)) !important;
}
.files-more-menu .el-dropdown-menu__item.is-danger-strong {
  font-weight: 600;
}
</style>
