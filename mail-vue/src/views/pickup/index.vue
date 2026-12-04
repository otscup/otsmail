<template>
  <div class="pickup-page">
    <div class="pickup-card">
      <div class="pickup-brand">
        <span class="pickup-mark">O</span>
        <div>
          <b>OTSCUP MAIL</b>
          <small>公开取件</small>
        </div>
      </div>

      <template v-if="!result">
        <h1>输入取件码</h1>
        <p class="pickup-desc">请输入分享者提供的 8 位取件码，无需登录即可查看文件。</p>

        <form class="pickup-form" @submit.prevent="submit">
          <label for="pickup-code">取件码</label>
          <input
              id="pickup-code"
              v-model="code"
              class="pickup-input"
              :class="{ 'is-error': !!error }"
              autocomplete="off"
              spellcheck="false"
              maxlength="16"
              inputmode="text"
              placeholder="例如 A2B3C4D5"
              @input="onCodeInput"/>

          <template v-if="needPassword">
            <label for="pickup-password">访问密码</label>
            <input
                id="pickup-password"
                v-model="password"
                class="pickup-input"
                type="password"
                autocomplete="off"
                placeholder="请输入访问密码"/>
          </template>

          <div v-if="error" class="pickup-error">
            <span>{{ error }}</span>
          </div>

          <button type="submit" class="pickup-submit" :disabled="loading || !formatOk">
            {{ loading ? '正在取件…' : (needPassword ? '验证并取件' : '取件') }}
          </button>
        </form>

        <p class="pickup-hint">取件码由分享者生成，区分大小写不敏感，可忽略空格与短横线。</p>
      </template>

      <template v-else>
        <h1 class="pickup-result-title">{{ result.share.title || '分享内容' }}</h1>
        <div class="pickup-tags">
          <span class="pickup-tag">{{ kindLabel }}</span>
          <span class="pickup-tag" :class="result.share.allowDownload ? 'is-allow' : 'is-view'">
            {{ result.share.allowDownload ? '可查看 · 可下载' : '仅可查看' }}
          </span>
          <span v-if="result.share.expireTime" class="pickup-tag">
            {{ result.share.expireTime }} 到期
          </span>
        </div>

        <div class="pickup-files">
          <div class="pickup-files-head">
            <span>文件（{{ result.files.total }}）</span>
            <span v-if="result.files.total > result.files.items.length" class="pickup-more">
              仅显示前 {{ result.files.items.length }} 个
            </span>
          </div>
          <div v-for="(item, idx) in result.files.items" :key="idx" class="pickup-file">
            <Icon :icon="item.previewable ? 'mdi:file-eye-outline' : 'mdi:file-outline'" width="18" height="18"/>
            <span class="pickup-file-name" :title="item.filename">{{ item.filename }}</span>
            <span class="pickup-file-size">{{ formatBytes(item.size) }}</span>
          </div>
          <div v-if="!result.files.items.length" class="pickup-file is-empty">该分享没有可列出的文件</div>
        </div>

        <button type="button" class="pickup-submit" @click="openResult">查看内容</button>
        <button type="button" class="pickup-secondary" @click="reset">继续取件</button>
      </template>
    </div>
    <p class="pickup-foot">OTSCUP Mail · 取件码链接仅限本人使用</p>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { Icon } from '@iconify/vue'
import { formatBytes } from '@/utils/file-utils.js'

// 公开接口挂在 Worker 根路径（/pick/check），不走 /api 前缀；release 下与站点同源
const API_BASE = String(import.meta.env.VITE_BASE_URL || '/api')
const PUBLIC_ORIGIN = API_BASE.replace(/\/api\/?$/, '')

const code = ref('')
const password = ref('')
const loading = ref(false)
const error = ref('')
const needPassword = ref(false)
const result = ref(null)

function normalize(input) {
  return String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
}

const formatOk = computed(() => code.value.length === 8)

function onCodeInput() {
  code.value = normalize(code.value)
  if (error.value) error.value = ''
}

const kindLabel = computed(() => {
  const kind = Number(result.value?.share?.kind)
  if (kind === 0) return '整封邮件'
  if (kind === 1) return '邮件附件'
  return '文件'
})

const REASON_TEXT = {
  invalid_code: '请输入 8 位取件码（不含 0、O、1、I 等易混淆字符）。',
  not_found: '取件码不存在或分享已被取消。',
  expired: '该分享已过期。',
  view_exhausted: '该分享的查看次数已用完。',
  download_exhausted: '该分享的下载次数已用完。',
  unavailable: '分享的内容已被删除或不可用。',
  bad_password: '访问密码不正确。'
}

async function submit() {
  if (loading.value) return
  code.value = normalize(code.value)
  if (code.value.length !== 8) {
    error.value = REASON_TEXT.invalid_code
    return
  }
  loading.value = true
  error.value = ''
  try {
    const res = await fetch(`${PUBLIC_ORIGIN}/pick/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code.value, password: password.value })
    })
    const payload = await res.json().catch(() => null)
    if (!payload) {
      error.value = '服务暂时不可用，请稍后重试。'
      return
    }
    if (payload.code === 429) {
      error.value = '尝试次数过多，请稍后再试。'
      return
    }
    if (payload.code !== 200) {
      error.value = payload.message || '服务暂时不可用，请稍后重试。'
      return
    }
    const data = payload.data || {}
    if (!data.ok) {
      if (data.reason === 'need_password') {
        needPassword.value = true
        error.value = '该分享需要访问密码。'
        return
      }
      error.value = REASON_TEXT[data.reason] || '取件失败，请稍后重试。'
      return
    }
    result.value = data
  } catch (e) {
    error.value = '网络异常，请检查网络后重试。'
  } finally {
    loading.value = false
  }
}

function openResult() {
  if (result.value?.redirect) window.location.href = result.value.redirect
}

function reset() {
  result.value = null
  code.value = ''
  password.value = ''
  needPassword.value = false
  error.value = ''
}
</script>

<style scoped>
.pickup-page {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 32px 16px;
  background: radial-gradient(1200px 600px at 20% 0%, #eaf2ff 0%, #f6f7f9 55%, #f2f4f8 100%);
  color: #1c1f23;
}
.pickup-card {
  width: min(460px, 100%);
  padding: 28px 28px 24px;
  border: 1px solid #e7e9ee;
  border-radius: 18px;
  background: #fff;
  box-shadow: 0 18px 50px rgba(20, 30, 50, 0.09);
}
.pickup-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 22px;
}
.pickup-mark {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 11px;
  background: #0e70df;
  color: #fff;
  font-weight: 800;
  font-size: 18px;
}
.pickup-brand b {
  display: block;
  font-size: 14px;
  letter-spacing: 0.06em;
}
.pickup-brand small {
  color: #8a919c;
  font-size: 11px;
}
.pickup-card h1 {
  margin: 0 0 8px;
  font-size: 21px;
  line-height: 1.35;
  word-break: break-word;
}
.pickup-desc {
  margin: 0 0 20px;
  color: #6b7280;
  font-size: 13px;
  line-height: 1.7;
}
.pickup-form label {
  display: block;
  margin: 14px 0 6px;
  color: #6b7280;
  font-size: 12px;
}
.pickup-input {
  width: 100%;
  height: 46px;
  padding: 0 14px;
  border: 1px solid #d9dde5;
  border-radius: 11px;
  font-size: 17px;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.pickup-input::placeholder {
  letter-spacing: normal;
  font-size: 14px;
  color: #b3bac6;
}
.pickup-input:focus {
  border-color: #0e70df;
  box-shadow: 0 0 0 3px rgba(14, 112, 223, 0.12);
}
.pickup-input.is-error {
  border-color: #e5484d;
}
.pickup-error {
  margin-top: 12px;
  padding: 9px 12px;
  border: 1px solid #ffd9d9;
  border-radius: 9px;
  background: #fff4f4;
  color: #b42318;
  font-size: 12.5px;
}
.pickup-submit {
  width: 100%;
  height: 46px;
  margin-top: 18px;
  border: 0;
  border-radius: 11px;
  background: #0e70df;
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease;
}
.pickup-submit:hover:enabled {
  background: #0b5fbe;
}
.pickup-submit:disabled {
  background: #b9c6d8;
  cursor: not-allowed;
}
.pickup-secondary {
  width: 100%;
  height: 42px;
  margin-top: 10px;
  border: 1px solid #d9dde5;
  border-radius: 11px;
  background: #fff;
  color: #445;
  font-size: 14px;
  cursor: pointer;
}
.pickup-secondary:hover {
  background: #f5f7fb;
}
.pickup-hint {
  margin: 14px 0 0;
  color: #98a0ab;
  font-size: 12px;
  line-height: 1.6;
}
.pickup-result-title {
  margin-bottom: 10px !important;
}
.pickup-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 16px;
}
.pickup-tag {
  padding: 3px 9px;
  border-radius: 999px;
  background: #f1f3f7;
  color: #5f6f86;
  font-size: 11.5px;
}
.pickup-tag.is-allow {
  background: #ecfdf3;
  color: #067647;
}
.pickup-tag.is-view {
  background: #eff6ff;
  color: #1d4ed8;
}
.pickup-files {
  border: 1px solid #eceef3;
  border-radius: 12px;
  overflow: hidden;
}
.pickup-files-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 12px;
  background: #f8fafc;
  color: #6b7280;
  font-size: 12px;
}
.pickup-more {
  color: #98a0ab;
}
.pickup-file {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid #eef0f4;
  font-size: 13px;
  color: #3c4654;
}
.pickup-file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pickup-file-size {
  flex: 0 0 auto;
  color: #98a0ab;
  font-size: 11.5px;
}
.pickup-file.is-empty {
  justify-content: center;
  color: #98a0ab;
}
.pickup-foot {
  margin-top: 18px;
  color: #9aa1ad;
  font-size: 11.5px;
}
@media (max-width: 480px) {
  .pickup-card { padding: 22px 18px 20px; }
  .pickup-page { padding: 20px 12px; }
}
</style>
