import http from "@/axios/index.js";

export function aiReply(emailId, tone) {
    return http.post('/ai/reply', {emailId, tone})
}

export function aiSummary(emailId, lang) {
    return http.post('/ai/summary', {emailId, lang})
}

export function aiPolish(text, lang) {
    return http.post('/ai/polish', {text, lang})
}

export function aiCommand(text, accountId, history = [], replyEmailId = 0) {
    return http.post('/ai/command', {text, accountId, history, replyEmailId})
}

export function aiClassify() {
    return http.post('/ai/classify', {})
}

// ---- 站内 agent（写动作需二次确认） ----

export function aiAgentRun(instruction, history = []) {
    return http.post('/ai/agent/run', {instruction, history})
}

export function aiAgentConfirm(actionId, runId, runToken) {
    return http.post('/ai/agent/confirm', {actionId, runId, runToken})
}

export function aiAgentCancel(actionId) {
    return http.post('/ai/agent/cancel', {actionId})
}

export function aiAgentPending() {
    return http.get('/ai/agent/pending')
}

export function aiAgentConfig() {
    return http.get('/ai/agent/config')
}

export function aiAgentSaveConfig(data) {
    return http.post('/ai/agent/config', data)
}

export function aiTrustedAdd(email, note = '') {
    return http.post('/ai/agent/trusted/add', {email, note})
}

export function aiTrustedDelete(email) {
    return http.post('/ai/agent/trusted/delete', {email})
}

export function aiAgentAudit(limit = 50) {
    return http.get('/ai/agent/audit', {params: {limit}})
}

// ---- 技能 ----

export function aiSkills() {
    return http.get('/ai/skills')
}

export function aiSkillRun(skillId, params = {}) {
    return http.post('/ai/skills/run', {skillId, params})
}

// ---- 记忆 ----

export function aiMemoryList() {
    return http.get('/ai/memory')
}

export function aiMemorySave(scope, key, value) {
    return http.post('/ai/memory/save', {scope, key, value})
}

export function aiMemoryDelete(memoryId) {
    return http.post('/ai/memory/delete', {memoryId})
}

// ---- 定时任务 / 报告 ----

export function aiSchedules() {
    return http.get('/ai/schedules')
}

export function aiScheduleSave(data) {
    return http.post('/ai/schedules/save', data)
}

export function aiScheduleDelete(scheduleId) {
    return http.post('/ai/schedules/delete', {scheduleId})
}

export function aiReports(limit = 30) {
    return http.get('/ai/reports', {params: {limit}})
}

export function aiReportRead(reportId) {
    return http.post('/ai/reports/read', {reportId})
}

// ---- 出站 MCP 服务器 ----

export function aiMcpServers() {
    return http.get('/ai/mcp/servers')
}

export function aiMcpServerSave(data) {
    return http.post('/ai/mcp/servers/save', data)
}

export function aiMcpServerDelete(serverId) {
    return http.post('/ai/mcp/servers/delete', {serverId})
}

export function aiMcpServerTest(serverId) {
    return http.post('/ai/mcp/servers/test', {serverId})
}
