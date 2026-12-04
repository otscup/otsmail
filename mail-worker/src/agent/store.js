/**
 * Agent 数据访问层
 *
 * 全部使用 D1 原生 SQL（不引入新 ORM 实体），表结构见
 * migrations/2026-12-02-01-agent.sql 与 init.js 的 otsmail_44DB。
 * 迁移未执行时抛出可识别的 missingTable 错误，由 API 层统一提示。
 */
export function isMissingAgentTable(e) {
	return /no such table:\s*agent_/i.test(String(e?.message || e));
}

function db(c) {
	if (!c?.env?.db) throw new Error('database binding is missing');
	return c.env.db;
}

async function all(c, sql, params = []) {
	const { results } = await db(c).prepare(sql).bind(...params).all();
	return results || [];
}

async function one(c, sql, params = []) {
	return await db(c).prepare(sql).bind(...params).first();
}

async function run(c, sql, params = []) {
	return await db(c).prepare(sql).bind(...params).run();
}

function mapConfig(row) {
	if (!row) return { enabled: 0, inboundAddress: '' };
	return { enabled: Number(row.enabled) || 0, inboundAddress: String(row.inbound_address || '') };
}

function mapPending(row) {
	if (!row) return null;
	return {
		actionId: Number(row.action_id),
		runId: String(row.run_id || ''),
		toolName: String(row.tool_name || ''),
		args: safeParse(row.args_json),
		argsHash: String(row.args_hash || ''),
		risk: String(row.risk || 'write'),
		status: String(row.status || 'pending'),
		note: String(row.note || ''),
		source: String(row.run_source || ''),
		result: safeParse(row.result_json),
		createTime: String(row.create_time || '')
	};
}

function safeParse(text) {
	if (!text) return null;
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

// ---- 配置 ----

export async function getConfig(c, userId) {
	return mapConfig(await one(c, 'SELECT * FROM agent_config WHERE user_id = ?', [Number(userId)]));
}

export async function saveConfig(c, userId, { enabled, inboundAddress }) {
	await run(c, `
		INSERT INTO agent_config (user_id, enabled, inbound_address, update_time)
		VALUES (?, ?, ?, ?)
		ON CONFLICT(user_id) DO UPDATE SET
			enabled = excluded.enabled,
			inbound_address = excluded.inbound_address,
			update_time = excluded.update_time
	`, [Number(userId), enabled ? 1 : 0, String(inboundAddress || ''), new Date().toISOString()]);
	return mapConfig(await one(c, 'SELECT * FROM agent_config WHERE user_id = ?', [Number(userId)]));
}

export async function findConfigByInbound(c, address) {
	const row = await one(c, 'SELECT * FROM agent_config WHERE inbound_address = ? LIMIT 1', [String(address || '')]);
	return row ? { userId: Number(row.user_id), ...mapConfig(row) } : null;
}

// ---- 白名单 ----

export async function listWhitelist(c, userId) {
	return await all(c, 'SELECT email, note, create_time AS createTime FROM agent_trusted_sender WHERE user_id = ? ORDER BY email', [Number(userId)]);
}

export async function addWhitelist(c, userId, email, note = '') {
	const normalized = String(email || '').trim().toLowerCase();
	if (!normalized) throw new Error('email is required');
	await run(c, `
		INSERT INTO agent_trusted_sender (user_id, email, note) VALUES (?, ?, ?)
		ON CONFLICT(user_id, email) DO UPDATE SET note = excluded.note
	`, [Number(userId), normalized, String(note || '').slice(0, 200)]);
}

export async function removeWhitelist(c, userId, email) {
	await run(c, 'DELETE FROM agent_trusted_sender WHERE user_id = ? AND email = ?', [Number(userId), String(email || '').trim().toLowerCase()]);
}

// ---- 运行 ----

export async function createRun(c, { runId, userId, source, instruction, status = 'running' }) {
	await run(c, `
		INSERT INTO agent_run (run_id, user_id, source, status, instruction, tainted)
		VALUES (?, ?, ?, ?, ?, 0)
	`, [String(runId), Number(userId), String(source), String(status), String(instruction || '').slice(0, 4000)]);
}

export async function queuedRuns(c, source, limit = 5) {
	const rows = await all(c, `
		SELECT run_id AS runId, user_id AS userId, source, instruction
		FROM agent_run WHERE status = 'queued' AND source = ?
		ORDER BY create_time LIMIT ?
	`, [String(source), Math.min(20, Math.max(1, Number(limit) || 5))]);
	return rows.map(row => ({
		runId: String(row.runId),
		userId: Number(row.userId),
		source: String(row.source),
		instruction: String(row.instruction || '')
	}));
}

export async function claimRun(c, runId) {
	const res = await run(c, "UPDATE agent_run SET status = 'running' WHERE run_id = ? AND status = 'queued'", [String(runId)]);
	return Number(res?.meta?.changes || 0) > 0;
}

export async function finishRun(c, { runId, status = 'done', tainted = 0, error = '' }) {
	await run(c, `
		UPDATE agent_run SET status = ?, tainted = ?, error = ?, finish_time = ? WHERE run_id = ?
	`, [String(status), tainted ? 1 : 0, String(error || '').slice(0, 1000), new Date().toISOString(), String(runId)]);
}

export async function getRun(c, runId) {
	return await one(c, 'SELECT * FROM agent_run WHERE run_id = ?', [String(runId)]);
}

// ---- 待确认动作 ----

export async function createPending(c, { userId, runId, toolName, args, argsHash, risk, note = '' }) {
	const result = await run(c, `
		INSERT INTO agent_pending_action (user_id, run_id, tool_name, args_json, args_hash, risk, status, note)
		VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
	`, [Number(userId), String(runId || ''), String(toolName), JSON.stringify(args || {}), String(argsHash || ''), String(risk || 'write'), String(note || '').slice(0, 500)]);
	return Number(result?.meta?.last_row_id || result?.meta?.lastRowId || 0);
}

export async function listPending(c, userId, status = 'pending', limit = 20) {
	const rows = await all(c, `
		SELECT p.*, r.source AS run_source FROM agent_pending_action p
		LEFT JOIN agent_run r ON r.run_id = p.run_id
		WHERE p.user_id = ? AND p.status = ?
		ORDER BY p.action_id DESC LIMIT ?
	`, [Number(userId), String(status), Math.min(50, Math.max(1, Number(limit) || 20))]);
	return rows.map(mapPending);
}

export async function getPending(c, userId, actionId) {
	const row = await one(c, `
		SELECT p.*, r.source AS run_source FROM agent_pending_action p
		LEFT JOIN agent_run r ON r.run_id = p.run_id
		WHERE p.action_id = ? AND p.user_id = ?
	`, [Number(actionId), Number(userId)]);
	return mapPending(row);
}

// 状态写入失败时重试几次，尽量不让动作卡在 executing
export async function decidePending(c, actionId, status, result = null, attempts = 3) {
	const payload = [String(status), result ? JSON.stringify(result).slice(0, 4000) : '', new Date().toISOString(), Number(actionId)];
	let lastError;
	for (let i = 0; i < attempts; i++) {
		try {
			await run(c, `
				UPDATE agent_pending_action SET status = ?, result_json = ?, decided_time = ? WHERE action_id = ?
			`, payload);
			return true;
		} catch (e) {
			lastError = e;
			if (i < attempts - 1) await new Promise(resolve => setTimeout(resolve, 40 * (i + 1)));
		}
	}
	throw lastError;
}

// executing 超过 10 分钟仍未收尾，视为上一次确认中断（handler 成功但状态写失败等），允许人工重新确认
const PENDING_EXECUTING_STALE_MS = 10 * 60 * 1000;

// 先原子抢占再执行：防止同一条待确认动作被并发确认两次（例如重复发信）
// 允许重试 failed；executing 超时后可重新抢占，避免动作永久卡死
export async function claimPending(c, userId, actionId) {
	const now = Date.now();
	const staleBefore = new Date(now - PENDING_EXECUTING_STALE_MS).toISOString();
	const res = await run(c, `
		UPDATE agent_pending_action SET status = 'executing', decided_time = ?
		WHERE action_id = ? AND user_id = ?
			AND (
				status IN ('pending', 'failed')
				OR (status = 'executing' AND (decided_time IS NULL OR decided_time < ?))
			)
	`, [new Date(now).toISOString(), Number(actionId), Number(userId), staleBefore]);
	return Number(res?.meta?.changes || 0) > 0;
}

export async function cancelPending(c, userId, actionId) {
	const res = await run(c, `
		UPDATE agent_pending_action SET status = 'cancelled', decided_time = ?
		WHERE action_id = ? AND user_id = ? AND status = 'pending'
	`, [new Date().toISOString(), Number(actionId), Number(userId)]);
	return Number(res?.meta?.changes || 0) > 0;
}

// ---- 审计 ----

export async function listAudit(c, userId, limit = 50) {
	return await all(c, `
		SELECT audit_id AS auditId, source, action, decision, reason, detail, create_time AS createTime
		FROM agent_audit WHERE user_id = ? ORDER BY audit_id DESC LIMIT ?
	`, [Number(userId), Math.min(100, Math.max(1, Number(limit) || 50))]);
}

// ---- 定时任务 ----

export function computeNextRun({ kind, atHour, dayOfWeek, from = new Date() }) {
	const hour = Math.min(23, Math.max(0, Number(atHour) || 0));
	const next = new Date(from.getTime());
	next.setUTCMinutes(0, 0, 0);
	if (String(kind) === 'weekly') {
		const target = Math.min(6, Math.max(0, Number(dayOfWeek) || 0));
		const diff = (target - next.getUTCDay() + 7) % 7;
		next.setUTCDate(next.getUTCDate() + diff);
		next.setUTCHours(hour, 0, 0, 0);
		if (next.getTime() <= from.getTime()) next.setUTCDate(next.getUTCDate() + 7);
		return next;
	}
	next.setUTCHours(hour, 0, 0, 0);
	if (next.getTime() <= from.getTime()) next.setUTCDate(next.getUTCDate() + 1);
	return next;
}

function mapSchedule(row) {
	return {
		scheduleId: Number(row.schedule_id),
		name: String(row.name || ''),
		kind: String(row.kind || 'daily'),
		atHour: Number(row.at_hour),
		dayOfWeek: Number(row.day_of_week),
		instruction: String(row.instruction || ''),
		deliver: String(row.deliver || 'inbox'),
		enabled: Number(row.enabled) || 0,
		lastRunAt: row.last_run_at || null,
		nextRunAt: row.next_run_at || null
	};
}

export async function listSchedules(c, userId) {
	const rows = await all(c, 'SELECT * FROM agent_schedule WHERE user_id = ? ORDER BY schedule_id DESC', [Number(userId)]);
	return rows.map(mapSchedule);
}

export async function saveSchedule(c, userId, params) {
	const id = Number(params.scheduleId) || 0;
	const kind = params.kind === 'weekly' ? 'weekly' : 'daily';
	const atHour = Math.min(23, Math.max(0, Number(params.atHour) || 0));
	const dayOfWeek = Math.min(6, Math.max(0, Number(params.dayOfWeek) || 0));
	const enabled = params.enabled === false || Number(params.enabled) === 0 ? 0 : 1;
	const next = computeNextRun({ kind, atHour, dayOfWeek });
	const nextIso = next.toISOString();
	if (id) {
		await run(c, `
			UPDATE agent_schedule SET name = ?, kind = ?, at_hour = ?, day_of_week = ?, instruction = ?,
				deliver = ?, enabled = ?, next_run_at = ? WHERE schedule_id = ? AND user_id = ?
		`, [String(params.name || '').slice(0, 100), kind, atHour, dayOfWeek,
			String(params.instruction || '').slice(0, 4000), String(params.deliver || 'inbox'),
			enabled, nextIso, id, Number(userId)]);
		return id;
	}
	const result = await run(c, `
		INSERT INTO agent_schedule (user_id, name, kind, at_hour, day_of_week, instruction, deliver, enabled, next_run_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, [Number(userId), String(params.name || '').slice(0, 100), kind, atHour, dayOfWeek,
		String(params.instruction || '').slice(0, 4000), String(params.deliver || 'inbox'), enabled, nextIso]);
	return Number(result?.meta?.last_row_id || result?.meta?.lastRowId || 0);
}

export async function deleteSchedule(c, userId, scheduleId) {
	await run(c, 'DELETE FROM agent_schedule WHERE schedule_id = ? AND user_id = ?', [Number(scheduleId), Number(userId)]);
}

export async function dueSchedules(c, nowIso) {
	const rows = await all(c, `
		SELECT * FROM agent_schedule WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
		ORDER BY next_run_at LIMIT 20
	`, [String(nowIso)]);
	return rows.map(row => ({ ...mapSchedule(row), userId: Number(row.user_id) }));
}

/**
 * 原子抢占到点的定时任务：条件更新 next_run_at，只有把旧时间推进成功的调用者才执行。
 * cron 重叠时 changes=0 的一方直接跳过，避免同一任务被并发执行两次。
 */
export async function claimScheduleRun(c, schedule) {
	const now = new Date();
	const next = computeNextRun({ ...schedule, from: now });
	const res = await run(c, `
		UPDATE agent_schedule SET last_run_at = ?, next_run_at = ?
		WHERE schedule_id = ? AND next_run_at = ?
	`, [now.toISOString(), next.toISOString(), Number(schedule.scheduleId), String(schedule.nextRunAt || '')]);
	return Number(res?.meta?.changes || 0) > 0;
}

// ---- 报告 ----

export async function addReport(c, { userId, scheduleId = 0, title, content }) {
	const result = await run(c, `
		INSERT INTO agent_report (user_id, schedule_id, title, content) VALUES (?, ?, ?, ?)
	`, [Number(userId), Number(scheduleId) || 0, String(title || '').slice(0, 200), String(content || '').slice(0, 20000)]);
	return Number(result?.meta?.last_row_id || result?.meta?.lastRowId || 0);
}

export async function listReports(c, userId, limit = 30) {
	return await all(c, `
		SELECT report_id AS reportId, schedule_id AS scheduleId, title, content, is_read AS isRead, create_time AS createTime
		FROM agent_report WHERE user_id = ? ORDER BY report_id DESC LIMIT ?
	`, [Number(userId), Math.min(100, Math.max(1, Number(limit) || 30))]);
}

export async function markReportRead(c, userId, reportId) {
	await run(c, 'UPDATE agent_report SET is_read = 1 WHERE report_id = ? AND user_id = ?', [Number(reportId), Number(userId)]);
}

// ---- 记忆 ----

function mapMemory(row) {
	return {
		memoryId: Number(row.memory_id),
		scope: String(row.scope || 'user'),
		key: String(row.mem_key || ''),
		value: String(row.value || ''),
		source: String(row.source || 'manual'),
		updateTime: row.update_time || null
	};
}

export async function listMemory(c, userId) {
	const rows = await all(c, 'SELECT * FROM agent_memory WHERE user_id = ? ORDER BY scope, mem_key', [Number(userId)]);
	return rows.map(mapMemory);
}

// 每用户记忆条数上限：读侧只取 30 条，没有写侧上限会被 MCP 直接写爆表
export const MEMORY_LIMIT = 200;

export async function upsertMemory(c, userId, { scope = 'user', key, value, source = 'manual' }) {
	const scopeName = ['user', 'contact', 'domain'].includes(String(scope)) ? String(scope) : 'user';
	const memKey = String(key || '').trim().slice(0, 200);
	const text = String(value || '').trim().slice(0, 2000);
	if (!memKey || !text) throw new Error('memory key and value are required');

	const existing = await one(c,
		'SELECT memory_id FROM agent_memory WHERE user_id = ? AND scope = ? AND mem_key = ?',
		[Number(userId), scopeName, memKey]);
	if (!existing) {
		const counted = await one(c, 'SELECT COUNT(*) AS n FROM agent_memory WHERE user_id = ?', [Number(userId)]);
		if (Number(counted?.n || 0) >= MEMORY_LIMIT) {
			throw new Error(`记忆条数已达上限（最多 ${MEMORY_LIMIT} 条），请先删除旧记忆`);
		}
	}

	const now = new Date().toISOString();
	await run(c, `
		INSERT INTO agent_memory (user_id, scope, mem_key, value, source, update_time)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(user_id, scope, mem_key) DO UPDATE SET
			value = excluded.value, source = excluded.source, update_time = excluded.update_time
	`, [Number(userId), scopeName, memKey, text, String(source || 'manual'), now]);
}

export async function deleteMemory(c, userId, memoryId) {
	await run(c, 'DELETE FROM agent_memory WHERE memory_id = ? AND user_id = ?', [Number(memoryId), Number(userId)]);
}

// ---- 外部 MCP 服务器 ----

function mapServer(row) {
	return {
		serverId: Number(row.server_id),
		name: String(row.name || ''),
		url: String(row.url || ''),
		authHeader: String(row.auth_header || ''),
		hasAuth: !!row.auth_value,
		enabled: Number(row.enabled) || 0,
		createTime: row.create_time || null
	};
}

export async function listServers(c, userId) {
	const rows = await all(c, 'SELECT * FROM agent_mcp_server WHERE user_id = ? ORDER BY server_id DESC', [Number(userId)]);
	return rows.map(mapServer);
}

export async function getServer(c, userId, serverId) {
	return await one(c, 'SELECT * FROM agent_mcp_server WHERE server_id = ? AND user_id = ?', [Number(serverId), Number(userId)]);
}

export async function saveServer(c, userId, { serverId, name, url, authHeader, authValue, enabled }) {
	const id = Number(serverId) || 0;
	if (id) {
		await run(c, `
			UPDATE agent_mcp_server SET name = ?, url = ?, auth_header = ?, enabled = ? WHERE server_id = ? AND user_id = ?
		`, [String(name || '').slice(0, 100), String(url || ''), String(authHeader || ''), enabled === false ? 0 : 1, id, Number(userId)]);
		if (authValue) {
			await run(c, 'UPDATE agent_mcp_server SET auth_value = ? WHERE server_id = ? AND user_id = ?', [String(authValue), id, Number(userId)]);
		}
		return id;
	}
	const result = await run(c, `
		INSERT INTO agent_mcp_server (user_id, name, url, auth_header, auth_value, enabled)
		VALUES (?, ?, ?, ?, ?, ?)
	`, [Number(userId), String(name || '').slice(0, 100), String(url || ''), String(authHeader || ''), String(authValue || ''), enabled === false ? 0 : 1]);
	return Number(result?.meta?.last_row_id || result?.meta?.lastRowId || 0);
}

export async function deleteServer(c, userId, serverId) {
	await run(c, 'DELETE FROM agent_mcp_server WHERE server_id = ? AND user_id = ?', [Number(serverId), Number(userId)]);
}

export default {
	isMissingAgentTable,
	getConfig,
	saveConfig,
	findConfigByInbound,
	listWhitelist,
	addWhitelist,
	removeWhitelist,
	createRun,
	queuedRuns,
	claimRun,
	finishRun,
	getRun,
	createPending,
	listPending,
	getPending,
	decidePending,
	claimPending,
	cancelPending,
	listAudit,
	computeNextRun,
	listSchedules,
	saveSchedule,
	deleteSchedule,
	dueSchedules,
	claimScheduleRun,
	addReport,
	listReports,
	markReportRead,
	listMemory,
	upsertMemory,
	deleteMemory,
	listServers,
	getServer,
	saveServer,
	deleteServer
};
