<template>
  <Teleport to="body">
    <div v-if="modelValue" class="agent-console-mask" @click.self="close">
      <section class="agent-console" role="dialog" aria-modal="true">
        <header class="agent-console-head">
          <div>
            <strong>{{ L.title }}</strong>
            <span class="agent-console-tip">{{ L.trustTip }}</span>
          </div>
          <button type="button" class="agent-close" @click="close">×</button>
        </header>

        <nav class="agent-tabs">
          <button v-for="tab in tabs" :key="tab.key" type="button"
                  :class="{active: current === tab.key}" @click="switchTab(tab.key)">
            {{ tab.label }}
          </button>
        </nav>

        <div class="agent-body">
          <!-- 待确认动作（来自邮件/定时任务，站内聊天里的在对话中确认） -->
          <div v-if="current === 'pending'">
            <ul class="agent-list">
              <li v-for="item in pendingActions" :key="item.actionId" class="agent-pending-item">
                <div class="agent-pending-main">
                  <div><strong>{{ item.toolName }}</strong> <span class="agent-audit-decision">{{ item.source }}</span></div>
                  <pre>{{ pretty(item.args) }}</pre>
                  <p v-if="item.note" class="agent-hint">{{ item.note }}</p>
                </div>
                <div class="agent-inline">
                  <button v-if="item.source !== 'web_chat'" type="button" @click="confirmPending(item)">{{ L.confirm }}</button>
                  <button type="button" @click="cancelPending(item)">{{ L.delete }}</button>
                </div>
              </li>
            </ul>
            <p v-if="!pendingActions.length" class="agent-hint">{{ L.empty }}</p>
            <p class="agent-hint">{{ L.pendingHint }}</p>
          </div>

          <!-- 信任配置 -->
          <div v-if="current === 'trust'">
            <label class="agent-row">
              <input type="checkbox" :checked="config.enabled === 1" @change="saveAgentConfig($event.target.checked)"/>
              <span>{{ L.enableAgent }}</span>
            </label>
            <div class="agent-field">
              <label>{{ L.inboundAddress }}</label>
              <div class="agent-inline">
                <input v-model="inboundAddress" :placeholder="L.inboundPlaceholder"/>
                <button type="button" @click="saveAgentConfig(config.enabled === 1)">{{ L.save }}</button>
              </div>
              <p class="agent-hint">{{ L.inboundHint }}</p>
            </div>

            <div class="agent-field">
              <label>{{ L.whitelist }}</label>
              <div class="agent-inline">
                <input v-model="newTrusted" placeholder="name@example.com"/>
                <button type="button" @click="addTrusted">{{ L.add }}</button>
              </div>
              <ul class="agent-list">
                <li v-for="item in whitelist" :key="item.email">
                  <span>{{ item.email }}</span>
                  <button type="button" @click="removeTrusted(item.email)">{{ L.delete }}</button>
                </li>
              </ul>
            </div>

            <div class="agent-field">
              <label>{{ L.audit }}</label>
              <ul class="agent-list agent-audit">
                <li v-for="item in audit" :key="item.auditId">
                  <span class="agent-audit-decision" :class="item.decision">{{ item.decision }}</span>
                  {{ item.action }} · {{ item.reason }} · {{ item.createTime }}
                </li>
              </ul>
            </div>
          </div>

          <!-- 记忆 -->
          <div v-if="current === 'memory'">
            <div class="agent-inline">
              <select v-model="memoryForm.scope">
                <option value="user">user</option>
                <option value="contact">contact</option>
                <option value="domain">domain</option>
              </select>
              <input v-model="memoryForm.key" :placeholder="L.memoryKey"/>
              <input v-model="memoryForm.value" :placeholder="L.memoryValue"/>
              <button type="button" @click="saveMemory">{{ L.add }}</button>
            </div>
            <ul class="agent-list">
              <li v-for="item in memories" :key="item.memoryId">
                <span>[{{ item.scope }}] {{ item.key }}: {{ item.value }}</span>
                <button type="button" @click="removeMemory(item.memoryId)">{{ L.delete }}</button>
              </li>
            </ul>
            <p v-if="!memories.length" class="agent-hint">{{ L.empty }}</p>
          </div>

          <!-- 定时任务 -->
          <div v-if="current === 'schedule'">
            <div class="agent-form">
              <input v-model="scheduleForm.name" :placeholder="L.scheduleName"/>
              <select v-model="scheduleForm.kind">
                <option value="daily">{{ L.daily }}</option>
                <option value="weekly">{{ L.weekly }}</option>
              </select>
              <input v-model.number="scheduleForm.atHour" type="number" min="0" max="23" :placeholder="L.atHour"/>
              <p class="agent-hint">{{ localHourHint }}</p>
              <select v-model="scheduleForm.deliver">
                <option value="inbox">{{ L.deliverInbox }}</option>
                <option value="telegram">Telegram</option>
              </select>
              <textarea v-model="scheduleForm.instruction" :placeholder="L.scheduleInstruction"></textarea>
              <button type="button" @click="saveSchedule">{{ L.add }}</button>
            </div>
            <ul class="agent-list">
              <li v-for="item in schedules" :key="item.scheduleId">
                <span>{{ item.name }} · {{ item.kind }} {{ item.atHour }}:00 UTC · {{ item.deliver }}</span>
                <button type="button" @click="removeSchedule(item.scheduleId)">{{ L.delete }}</button>
              </li>
            </ul>
            <p class="agent-hint">{{ L.scheduleHint }}</p>

            <div class="agent-field">
              <label>{{ L.reports }}</label>
              <ul class="agent-list agent-reports">
                <li v-for="item in reports" :key="item.reportId">
                  <strong>{{ item.title }}</strong>
                  <pre>{{ item.content }}</pre>
                </li>
              </ul>
              <p v-if="!reports.length" class="agent-hint">{{ L.empty }}</p>
            </div>
          </div>

          <!-- 出站 MCP -->
          <div v-if="current === 'mcp'">
            <div class="agent-form">
              <input v-model="mcpForm.name" :placeholder="L.serverName"/>
              <input v-model="mcpForm.url" placeholder="https://example.com/mcp"/>
              <input v-model="mcpForm.authHeader" :placeholder="L.authHeader"/>
              <input v-model="mcpForm.authValue" :placeholder="L.authValue" type="password"/>
              <button type="button" @click="saveMcpServer">{{ L.add }}</button>
            </div>
            <ul class="agent-list">
              <li v-for="item in servers" :key="item.serverId">
                <span>{{ item.name }} · {{ item.url }}</span>
                <span class="agent-inline">
                  <button type="button" @click="testMcpServer(item.serverId)">{{ L.test }}</button>
                  <button type="button" @click="removeMcpServer(item.serverId)">{{ L.delete }}</button>
                </span>
              </li>
            </ul>
            <p class="agent-hint">{{ L.mcpHint }}</p>
          </div>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<script setup>
import {computed, ref, watch} from 'vue'
import {useI18n} from 'vue-i18n'
import {ElMessage, ElMessageBox} from 'element-plus'
import {
  aiAgentAudit, aiAgentCancel, aiAgentConfirm, aiAgentConfig, aiAgentPending, aiAgentSaveConfig, aiMcpServerDelete,
  aiMcpServerSave, aiMcpServerTest, aiMcpServers, aiMemoryDelete, aiMemoryList, aiMemorySave, aiReports,
  aiScheduleDelete, aiScheduleSave, aiSchedules, aiTrustedAdd, aiTrustedDelete
} from '@/request/ai.js'

const props = defineProps({modelValue: {type: Boolean, default: false}})
const emit = defineEmits(['update:modelValue'])
const {locale} = useI18n()
const isZh = computed(() => String(locale.value || '').toLowerCase().startsWith('zh'))

const L = computed(() => isZh.value ? {
  title: 'Agent 管理',
  trustTip: '只有白名单邮件与站内输入能触发工具；写动作一律先确认',
  enableAgent: '启用专用邮箱触发',
  inboundAddress: '专用收件地址',
  inboundPlaceholder: 'agent@example.com（必须是你的收件地址）',
  inboundHint: '只有白名单发件人发到该地址、且 SPF/DMARC 通过时才会触发 agent；校验失败会写入审计。',
  whitelist: '发件人白名单',
  add: '添加', save: '保存', delete: '删除', test: '测试', empty: '暂无数据',
  audit: '最近审计',
  memoryKey: '键（联系人或域名）', memoryValue: '记忆内容',
  scheduleName: '任务名称', daily: '每天', weekly: '每周', atHour: 'UTC 小时 0-23',
  deliverInbox: '站内报告', scheduleInstruction: '任务指令',
  scheduleHint: '定时任务由现有 cron 每 5 分钟检查；结果写入站内报告，写动作仍需确认。',
  reports: '定时报告',
  serverName: '服务器名称', authHeader: '认证头（可选，如 Authorization）', authValue: '认证值（加密保存）',
  mcpHint: '外部 MCP 工具默认按需确认执行；只有 https 且非内网地址可用。',
  confirm: '确认执行',
  pendingHint: '来自邮件触发或定时任务的动作可在这里确认；站内聊天产生的动作请回到对话中确认（带运行令牌）。'
} : {
  title: 'Agent settings',
  trustTip: 'Only whitelisted mail and in-site input can trigger tools; writes always require confirmation',
  enableAgent: 'Enable dedicated-address trigger',
  inboundAddress: 'Dedicated inbound address',
  inboundPlaceholder: 'agent@example.com (must be your address)',
  inboundHint: 'Triggers only when a whitelisted sender writes to this address and SPF/DMARC passes. Failures are audited.',
  whitelist: 'Trusted senders',
  add: 'Add', save: 'Save', delete: 'Delete', test: 'Test', empty: 'Nothing here',
  audit: 'Recent audit',
  memoryKey: 'Key (contact or domain)', memoryValue: 'Memory value',
  scheduleName: 'Task name', daily: 'Daily', weekly: 'Weekly', atHour: 'UTC hour 0-23',
  deliverInbox: 'In-site report', scheduleInstruction: 'Instruction',
  scheduleHint: 'Schedules are checked by the existing cron every 5 minutes; writes still require confirmation.',
  reports: 'Scheduled reports',
  serverName: 'Server name', authHeader: 'Auth header (optional, e.g. Authorization)', authValue: 'Auth value (encrypted)',
  mcpHint: 'Remote MCP tools always require confirmation; https and public hosts only.',
  confirm: 'Confirm',
  pendingHint: 'Actions from mail triggers or schedules can be confirmed here; chat actions must be confirmed in the conversation (run token required).'
})

const tabs = computed(() => [
  {key: 'pending', label: isZh.value ? '待确认' : 'Pending'},
  {key: 'trust', label: isZh.value ? '信任边界' : 'Trust'},
  {key: 'memory', label: isZh.value ? '记忆' : 'Memory'},
  {key: 'schedule', label: isZh.value ? '定时' : 'Schedule'},
  {key: 'mcp', label: isZh.value ? 'MCP' : 'MCP'}
])

const current = ref('pending')
const pendingActions = ref([])
const config = ref({enabled: 0, inboundAddress: ''})
const inboundAddress = ref('')
const whitelist = ref([])
const audit = ref([])
const newTrusted = ref('')
const memories = ref([])
const memoryForm = ref({scope: 'user', key: '', value: ''})
const schedules = ref([])
const scheduleForm = ref({name: '', kind: 'daily', atHour: 8, deliver: 'inbox', instruction: ''})
// 服务端 at_hour 按 UTC 解读；界面明确标注并换算本地时间，避免用户按本地时间误填
const tzOffset = -new Date().getTimezoneOffset() / 60
const localHourHint = computed(() => {
  const hour = Number(scheduleForm.value.atHour)
  const zone = `UTC${tzOffset >= 0 ? '+' : ''}${Number(tzOffset.toFixed(1))}`
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) {
    return isZh.value ? `按 UTC 填写；当前时区为 ${zone}` : `Enter a UTC hour; your timezone is ${zone}`
  }
  const local = ((Math.round(hour) + tzOffset) % 24 + 24) % 24
  const minutes = Math.round((local % 1) * 60)
  const localText = `${String(Math.floor(local)).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
  return isZh.value
    ? `UTC ${Math.round(hour)}:00 ≈ 本地 ${localText}（${zone}）；服务器按 UTC 执行。`
    : `UTC ${Math.round(hour)}:00 ≈ ${localText} local (${zone}); the server runs in UTC.`
})
const reports = ref([])
const servers = ref([])
const mcpForm = ref({name: '', url: '', authHeader: '', authValue: ''})

function close() {
  emit('update:modelValue', false)
}

function switchTab(key) {
  current.value = key
  loadTab()
}

async function loadTab() {
  try {
    if (current.value === 'pending') {
      pendingActions.value = await aiAgentPending() || []
    } else if (current.value === 'trust') {
      const data = await aiAgentConfig()
      config.value = data?.config || {enabled: 0, inboundAddress: ''}
      inboundAddress.value = config.value.inboundAddress || ''
      whitelist.value = data?.whitelist || []
      audit.value = data?.audit || []
    } else if (current.value === 'memory') {
      memories.value = await aiMemoryList() || []
    } else if (current.value === 'schedule') {
      schedules.value = await aiSchedules() || []
      reports.value = await aiReports(20) || []
    } else if (current.value === 'mcp') {
      servers.value = await aiMcpServers() || []
    }
  } catch (e) {
    // 拦截器已提示（多为迁移未执行）
  }
}

watch(() => props.modelValue, value => {
  if (value) loadTab()
})

async function saveAgentConfig(enabled) {
  try {
    config.value = await aiAgentSaveConfig({enabled, inboundAddress: inboundAddress.value})
    ElMessage.success(L.value.save)
  } catch (e) {
    // ignore
  }
}

async function addTrusted() {
  const email = newTrusted.value.trim()
  if (!email) return
  try {
    whitelist.value = await aiTrustedAdd(email) || []
    newTrusted.value = ''
  } catch (e) {
    // ignore
  }
}

async function removeTrusted(email) {
  try {
    whitelist.value = await aiTrustedDelete(email) || []
    audit.value = await aiAgentAudit(20) || []
  } catch (e) {
    // ignore
  }
}

async function saveMemory() {
  const {scope, key, value} = memoryForm.value
  if (!key.trim() || !value.trim()) return
  try {
    memories.value = await aiMemorySave(scope, key.trim(), value.trim()) || []
    memoryForm.value = {scope, key: '', value: ''}
  } catch (e) {
    // ignore
  }
}

async function removeMemory(memoryId) {
  try {
    memories.value = await aiMemoryDelete(memoryId) || []
  } catch (e) {
    // ignore
  }
}

async function saveSchedule() {
  const form = scheduleForm.value
  if (!form.instruction.trim()) return
  try {
    await aiScheduleSave({...form})
    schedules.value = await aiSchedules() || []
    scheduleForm.value = {name: '', kind: 'daily', atHour: 8, deliver: 'inbox', instruction: ''}
  } catch (e) {
    // ignore
  }
}

async function removeSchedule(scheduleId) {
  try {
    await ElMessageBox.confirm(isZh.value ? '删除该定时任务？' : 'Delete this schedule?', L.value.title)
    await aiScheduleDelete(scheduleId)
    schedules.value = await aiSchedules() || []
  } catch (e) {
    // cancelled or failed
  }
}

async function saveMcpServer() {
  const form = mcpForm.value
  if (!form.name.trim() || !form.url.trim()) return
  try {
    await aiMcpServerSave({...form})
    servers.value = await aiMcpServers() || []
    mcpForm.value = {name: '', url: '', authHeader: '', authValue: ''}
  } catch (e) {
    // ignore
  }
}

async function removeMcpServer(serverId) {
  try {
    await aiMcpServerDelete(serverId)
    servers.value = await aiMcpServers() || []
  } catch (e) {
    // ignore
  }
}

async function testMcpServer(serverId) {
  try {
    const data = await aiMcpServerTest(serverId)
    ElMessage.success(`${L.value.test}: ${data?.count || 0}`)
  } catch (e) {
    // ignore
  }
}

function pretty(value) {
  try {
    return JSON.stringify(value || {}, null, 2)
  } catch (e) {
    return String(value || '')
  }
}

async function confirmPending(item) {
  try {
    await aiAgentConfirm(item.actionId, item.runId, '')
    pendingActions.value = await aiAgentPending() || []
    ElMessage.success(L.value.confirm)
  } catch (e) {
    // ignore
  }
}

async function cancelPending(item) {
  try {
    await aiAgentCancel(item.actionId)
    pendingActions.value = await aiAgentPending() || []
  } catch (e) {
    // ignore
  }
}
</script>

<style scoped>
.agent-console-mask {
  position: fixed;
  inset: 0;
  z-index: 3000;
  background: rgba(0, 0, 0, .35);
  display: flex;
  align-items: center;
  justify-content: center;
}

.agent-console {
  width: min(680px, calc(100vw - 32px));
  max-height: min(78vh, 720px);
  display: flex;
  flex-direction: column;
  background: var(--el-bg-color, #fff);
  color: var(--el-text-color-primary, #222);
  border-radius: 14px;
  box-shadow: 0 18px 60px rgba(0, 0, 0, .25);
  overflow: hidden;
}

.agent-console-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px 10px;
  border-bottom: 1px solid var(--el-border-color-lighter, #eee);
}

.agent-console-tip {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  opacity: .7;
  line-height: 1.5;
}

.agent-close {
  border: 0;
  background: transparent;
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
  color: inherit;
}

.agent-tabs {
  display: flex;
  gap: 6px;
  padding: 10px 18px 0;
}

.agent-tabs button {
  border: 0;
  background: transparent;
  padding: 6px 10px;
  border-radius: 8px;
  cursor: pointer;
  color: inherit;
  opacity: .65;
}

.agent-tabs button.active {
  background: var(--el-fill-color-light, #f3f4f6);
  opacity: 1;
  font-weight: 600;
}

.agent-body {
  padding: 12px 18px 18px;
  overflow: auto;
}

.agent-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.agent-field {
  margin-bottom: 16px;
}

.agent-field > label {
  display: block;
  font-size: 13px;
  margin-bottom: 6px;
  opacity: .8;
}

.agent-inline {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}

.agent-inline input,
.agent-form input,
.agent-form select,
.agent-form textarea {
  flex: 1;
  min-width: 120px;
  padding: 7px 9px;
  border: 1px solid var(--el-border-color, #dcdfe6);
  border-radius: 8px;
  background: var(--el-bg-color, #fff);
  color: inherit;
}

.agent-form {
  display: grid;
  gap: 8px;
  margin-bottom: 12px;
}

.agent-form textarea {
  min-height: 64px;
  resize: vertical;
}

.agent-console button {
  padding: 6px 10px;
  border: 1px solid var(--el-border-color, #dcdfe6);
  border-radius: 8px;
  background: var(--el-bg-color, #fff);
  color: inherit;
  cursor: pointer;
}

.agent-list {
  list-style: none;
  padding: 0;
  margin: 8px 0 0;
  display: grid;
  gap: 6px;
}

.agent-list li {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  align-items: flex-start;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--el-fill-color-lighter, #fafafa);
  font-size: 13px;
  word-break: break-all;
}

.agent-list pre {
  margin: 4px 0 0;
  white-space: pre-wrap;
  font-size: 12px;
  opacity: .85;
}

.agent-hint {
  margin: 6px 0 0;
  font-size: 12px;
  opacity: .65;
  line-height: 1.6;
}

.agent-audit li {
  display: flex;
  gap: 8px;
  align-items: center;
}

.agent-audit-decision {
  font-weight: 600;
}

.agent-audit-decision.rejected,
.agent-audit-decision.failed {
  color: #d9534f;
}

.agent-audit-decision.approved {
  color: #2e9d5b;
}

.agent-reports li {
  flex-direction: column;
}

.agent-pending-item {
  align-items: flex-start;
}

.agent-pending-main {
  flex: 1;
  min-width: 0;
}

.agent-pending-main pre {
  margin: 6px 0 0;
  white-space: pre-wrap;
  word-break: break-all;
  font-size: 11px;
  background: rgba(0, 0, 0, .04);
  border-radius: 6px;
  padding: 6px;
}
</style>
