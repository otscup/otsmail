<template>
  <el-dialog v-model="visible" :title="$t('shareTitle')" width="min(520px, 94vw)" destroy-on-close
             class="share-dialog" @closed="reset">
    <div v-if="!result" class="share-form">
      <div class="share-target">
        <Icon icon="mdi:link-variant" width="18" height="18"/>
        <span class="share-target-title">{{ target?.title || $t('shareTitle') }}</span>
      </div>

      <div class="share-field">
        <label>{{ $t('shareExpire') }}</label>
        <el-select v-model="expireDays" style="width: 100%">
          <el-option :label="$t('shareExpire1')" :value="1"/>
          <el-option :label="$t('shareExpire7')" :value="7"/>
          <el-option :label="$t('shareExpire30')" :value="30"/>
          <el-option :label="$t('shareExpireNever')" :value="0"/>
        </el-select>
      </div>

      <div class="share-field">
        <label>{{ $t('shareMode') }}</label>
        <el-radio-group v-model="mode">
          <el-radio-button value="link">{{ $t('shareModeLink') }}</el-radio-button>
          <el-radio-button value="code">{{ $t('shareModeCode') }}</el-radio-button>
        </el-radio-group>
        <p class="share-hint">{{ mode === 'code' ? $t('shareCodeHint') : $t('shareLinkHint') }}</p>
      </div>

      <div class="share-field">
        <label>{{ $t('sharePassword') }}</label>
        <el-input v-model="password" show-password maxlength="64"
                  :placeholder="$t('sharePasswordPlaceholder')"/>
      </div>

      <div class="share-field share-switch">
        <div>
          <label>{{ $t('shareAllowDownload') }}</label>
          <p class="share-hint">{{ $t('shareAllowDownloadDesc') }}</p>
        </div>
        <el-switch v-model="allowDownload"/>
      </div>

      <div class="share-field">
        <label>{{ $t('shareViewLimit') }}</label>
        <el-input-number v-model="viewLimit" :min="0" :max="1000000" :step="1" step-strictly
                         controls-position="right" style="width: 100%"/>
        <p class="share-hint">{{ $t('shareLimitHint') }}</p>
      </div>

      <div class="share-field">
        <label>{{ $t('shareDownloadLimit') }}</label>
        <el-input-number v-model="downloadLimit" :min="0" :max="1000000" :step="1" step-strictly
                         :disabled="!allowDownload" controls-position="right" style="width: 100%"/>
        <p class="share-hint">{{ $t('shareDownloadLimitHint') }}</p>
      </div>

      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon class="share-error"/>
    </div>

    <div v-else class="share-result">
      <div class="share-result-head">
        <Icon icon="mdi:check-circle" width="22" height="22" color="#18a058"/>
        <span>{{ $t('shareCreated') }}</span>
      </div>

      <div v-if="result.code" class="share-code-box">
        <span class="share-code-label">{{ $t('shareCode') }}</span>
        <b class="share-code">{{ result.code }}</b>
        <el-button size="small" plain @click="copy(result.code)">{{ $t('shareCopy') }}</el-button>
      </div>
      <p v-if="result.code" class="share-hint">{{ $t('shareCodeResultHint', {url: pickupUrl}) }}</p>

      <div class="share-link-box">
        <span class="share-code-label">{{ $t('shareLink') }}</span>
        <el-input :model-value="result.url" readonly>
          <template #append>
            <el-button @click="copy(result.url)">{{ $t('shareCopy') }}</el-button>
          </template>
        </el-input>
      </div>

      <div class="share-result-meta">
        <span v-if="result.expireTime">{{ $t('shareExpireAt', {time: result.expireTime}) }}</span>
        <span v-else>{{ $t('shareExpireNever') }}</span>
        <span>{{ result.allowDownload ? $t('shareAllowDownload') : $t('shareOnlyView') }}</span>
        <span v-if="result.viewLimit">{{ $t('shareViewLimitValue', {n: result.viewLimit}) }}</span>
        <span v-if="result.downloadLimit">{{ $t('shareDownloadLimitValue', {n: result.downloadLimit}) }}</span>
        <span v-if="result.hasPassword">{{ $t('shareHasPassword') }}</span>
      </div>

      <div class="share-result-actions">
        <el-button @click="reset">{{ $t('shareCreateAnother') }}</el-button>
        <el-button type="primary" @click="openLink">{{ $t('shareOpen') }}</el-button>
      </div>
    </div>

    <template #footer v-if="!result">
      <el-button @click="visible = false">{{ $t('shareClose') }}</el-button>
      <el-button type="primary" :loading="loading" @click="submit">{{ $t('shareCreate') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { Icon } from '@iconify/vue'
import { ElMessage } from 'element-plus'
import { createShare } from '@/request/share.js'
import { useI18n } from 'vue-i18n'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  target: { type: Object, default: null }
})
const emit = defineEmits(['update:modelValue', 'created'])

const { t } = useI18n()

const visible = computed({
  get: () => props.modelValue,
  set: value => emit('update:modelValue', value)
})

const expireDays = ref(7)
const mode = ref('link')
const allowDownload = ref(true)
const viewLimit = ref(0)
const downloadLimit = ref(0)
const password = ref('')
const loading = ref(false)
const error = ref('')
const result = ref(null)

const pickupUrl = computed(() => `${location.origin}/pick`)

watch(() => props.modelValue, show => {
  if (show) reset()
})

function reset() {
  expireDays.value = 7
  mode.value = 'link'
  allowDownload.value = true
  viewLimit.value = 0
  downloadLimit.value = 0
  password.value = ''
  loading.value = false
  error.value = ''
  result.value = null
}

watch(allowDownload, value => {
  if (!value) downloadLimit.value = 0
})

async function submit() {
  if (loading.value || !props.target) return
  error.value = ''
  loading.value = true
  try {
    const payload = {
      kind: props.target.kind,
      emailId: props.target.emailId || 0,
      attId: props.target.attId || 0,
      fileId: props.target.fileId || 0,
      expireDays: expireDays.value,
      mode: mode.value,
      allowDownload: allowDownload.value,
      viewLimit: viewLimit.value || 0,
      downloadLimit: downloadLimit.value || 0,
      password: password.value
    }
    result.value = await createShare(payload)
    emit('created', result.value)
  } catch (e) {
    error.value = e?.message || t('operationFailed')
  } finally {
    loading.value = false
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

function openLink() {
  if (result.value?.url) window.open(result.value.url, '_blank', 'noopener,noreferrer')
}
</script>

<style scoped>
.share-target {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  margin-bottom: 16px;
  border-radius: 10px;
  background: var(--el-fill-color-light);
  color: var(--el-text-color-regular);
}
.share-target-title {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-weight: 600;
}
.share-field {
  margin-bottom: 16px;
}
.share-field > label {
  display: block;
  margin-bottom: 7px;
  font-size: 13px;
  color: var(--el-text-color-regular);
  font-weight: 600;
}
.share-hint {
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--el-text-color-secondary);
}
.share-switch {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}
.share-switch label {
  margin-bottom: 2px;
}
.share-switch .share-hint {
  margin: 0;
}
.share-error {
  margin-top: 4px;
}
.share-result-head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 650;
  margin-bottom: 16px;
}
.share-code-box {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  margin-bottom: 8px;
  border: 1px dashed var(--el-color-primary);
  border-radius: 10px;
  background: var(--el-color-primary-light-9);
}
.share-code-label {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  white-space: nowrap;
}
.share-code {
  flex: 1;
  font-size: 22px;
  letter-spacing: 4px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: var(--el-color-primary);
}
.share-link-box {
  margin-top: 14px;
}
.share-link-box .share-code-label {
  display: block;
  margin-bottom: 6px;
}
.share-result-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  margin-top: 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.share-result-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 18px;
}
</style>
