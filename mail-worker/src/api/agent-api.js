/**
 * 站内 agent API
 *
 * 信任边界：
 * - 运行入口只有 /ai/agent/run（或技能入口 /ai/skills/run），必须带登录 JWT；
 *   服务端下发 runToken，确认动作时校验 HMAC + 归属。
 * - 写动作永远不在 run 里执行，只写 agent_pending_action；
 *   /ai/agent/confirm 才真正调用工具，并再次校验参数摘要未被篡改。
 */
import app from '../hono/hono';
import result from '../model/result';
import userContext from '../security/user-context';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import * as store from '../agent/store.js';
import * as trust from '../agent/trust.js';
import { runAgent } from '../agent/runner';
import { listSkills, getSkill } from '../agent/skills.js';
import { createToolRegistry, toolRisk } from '../mcp/tools.js';
import { listRemoteTools, executeRemoteToolByName } from '../agent/mcp-client.js';
import { encryptSecret } from '../agent/crypto-box.js';
import { isPrivateUrl } from '../utils/url-safety.js';

function migrationError() {
	return new BizError('数据库尚未执行 agent 迁移（migrations/2026-12-02-01-agent.sql），请先确认后执行', 503);
}

function wrap(handler) {
	return async (c) => {
		try {
			return await handler(c);
		} catch (e) {
			if (store.isMissingAgentTable(e)) throw migrationError();
			throw e;
		}
	};
}

function sanitizeHistory(history) {
	if (!Array.isArray(history)) return [];
	return history.slice(-20)
		.filter(item => item && typeof item.text === 'string')
		.map(item => ({ role: item.role === 'assistant' ? 'assistant' : 'user', text: item.text.slice(0, 1000) }));
}

async function assertOwnsAddress(c, userId, address) {
	const row = await c.env.db.prepare(
		'SELECT account_id FROM account WHERE user_id = ? AND email = ? AND is_del = 0 LIMIT 1'
	).bind(Number(userId), String(address || '')).first();
	if (!row) throw new BizError('专用地址必须是当前账号已绑定的收件地址', 400);
}

// ---------- 运行 ----------

async function startRun(c, params, source) {
	const userId = userContext.getUserId(c);
	const instruction = String(params?.instruction || '').trim();
	const skillId = String(params?.skillId || '').trim();
	if (!instruction && !skillId) throw new BizError(t('aiEmptyText'), 400);
	if (skillId && !getSkill(skillId)) throw new BizError('技能不存在', 404);

	const { runId, runToken } = await trust.issueWebRun(c, userId);
	await store.createRun(c, {
		runId,
		userId,
		source,
		instruction: instruction || `[skill:${skillId}]`
	});
	const data = await runAgent({
		c,
		userId,
		runId,
		source,
		instruction,
		skillId,
		skillParams: params?.params || {},
		history: sanitizeHistory(params?.history)
	}).catch(async (e) => {
		await store.finishRun(c, { runId, status: 'failed', error: e?.message }).catch(() => {});
		throw e;
	});
	return { ...data, runToken };
}

app.post('/ai/agent/run', wrap(async (c) => {
	const data = await startRun(c, await c.req.json(), trust.TRUST_SOURCE.WEB_CHAT);
	return c.json(result.ok(data));
}));

app.post('/ai/skills/run', wrap(async (c) => {
	const params = await c.req.json();
	if (!params?.skillId) throw new BizError('缺少 skillId', 400);
	const data = await startRun(c, params, trust.TRUST_SOURCE.WEB_CHAT);
	return c.json(result.ok(data));
}));

app.get('/ai/skills', async (c) => {
	return c.json(result.ok(listSkills()));
});

// ---------- 待确认动作 ----------

app.get('/ai/agent/pending', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const status = String(c.req.query('status') || 'pending');
	const list = await store.listPending(c, userId, status, Number(c.req.query('limit')) || 20);
	return c.json(result.ok(list));
}));

app.post('/ai/agent/confirm', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const params = await c.req.json();
	const actionId = Number(params?.actionId) || 0;
	const action = await store.getPending(c, userId, actionId);
	if (!action) throw new BizError('待确认动作不存在', 404);
	if (action.status !== 'pending') throw new BizError('该动作已处理', 409);

	// 参数不可篡改：确认页展示的参数摘要必须与落库时一致
	const hash = await trust.argsHash(action.args);
	if (hash !== action.argsHash) {
		await trust.logDecision(c, {
			userId, source: 'confirm', action: action.toolName, decision: 'rejected', reason: 'args_hash_mismatch', detail: `#${actionId}`
		});
		throw new BizError('动作参数已变化，请重新发起', 409);
	}
	if (toolRisk(action.toolName) === 'read') {
		throw new BizError('只读动作不需要确认', 400);
	}

	const run = await store.getRun(c, action.runId);
	if (!run) {
		await trust.logDecision(c, {
			userId, source: 'confirm', action: action.toolName, decision: 'rejected', reason: 'run_not_found', detail: action.runId
		});
		throw new BizError('运行记录不存在', 404);
	}
	if (String(run.source) === trust.TRUST_SOURCE.WEB_CHAT) {
		const ok = await trust.verifyWebRun(c, { runId: action.runId, runToken: params?.runToken, userId });
		if (!ok) {
			await trust.logDecision(c, {
				userId, source: 'confirm', action: action.toolName, decision: 'rejected', reason: 'invalid_run_token', detail: action.runId
			});
			throw new BizError('运行令牌无效或已过期，请重新发起', 403);
		}
	}
	if (Number(run.user_id) !== Number(userId)) {
		await trust.logDecision(c, {
			userId, source: 'confirm', action: action.toolName, decision: 'rejected', reason: 'run_owner_mismatch', detail: action.runId
		});
		throw new BizError(t('unauthorized'), 403);
	}

	const tools = createToolRegistry(c, userId, { scope: 'user', auditVia: 'agent' });
	let tool = tools.find(item => item.name === action.toolName);
	if (!tool && String(action.toolName).startsWith('mcp__')) {
		// 远端 MCP 工具：确认阶段重新解析服务器并调用
		tool = {
			name: action.toolName,
			async handler(args) {
				return await executeRemoteToolByName(c, userId, action.toolName, args);
			}
		};
	}
	if (!tool) {
		await trust.logDecision(c, {
			userId, source: 'confirm', action: action.toolName, decision: 'rejected', reason: 'tool_not_found', detail: `#${actionId}`
		});
		throw new BizError('工具不存在', 404);
	}

	// 原子抢占，避免双击/并发请求把同一动作执行两次
	const claimed = await store.claimPending(c, userId, actionId);
	if (!claimed) throw new BizError('该动作已处理或正在执行', 409);

	try {
		const data = await tool.handler(action.args || {});
		try {
			await store.decidePending(c, actionId, 'confirmed', data);
		} catch (finalizeError) {
			// 动作已执行但状态没写进去：如实返回结果，10 分钟后可重新确认收尾
			console.error('agent pending finalize failed', { actionId, message: finalizeError?.message });
			await trust.logDecision(c, {
				userId, source: 'confirm', action: action.toolName, decision: 'approved', reason: 'finalize_failed', detail: `#${actionId}`
			}).catch(() => {});
			return c.json(result.ok({
				actionId,
				toolName: action.toolName,
				result: data,
				warning: '动作已执行，但状态写入失败；稍后可在列表重新确认以收尾'
			}));
		}
		await trust.logDecision(c, {
			userId, source: 'confirm', action: action.toolName, decision: 'approved', reason: 'user_confirmed', detail: `#${actionId}`
		});
		return c.json(result.ok({ actionId, toolName: action.toolName, result: data }));
	} catch (e) {
		try {
			await store.decidePending(c, actionId, 'failed', { error: e?.message || String(e) });
		} catch (finalizeError) {
			console.error('agent pending mark-failed failed', { actionId, message: finalizeError?.message });
		}
		await trust.logDecision(c, {
			userId, source: 'confirm', action: action.toolName, decision: 'failed', reason: 'execution_failed', detail: `#${actionId} ${e?.message || ''}`
		}).catch(() => {});
		throw e;
	}
}));

app.post('/ai/agent/cancel', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const params = await c.req.json();
	const actionId = Number(params?.actionId) || 0;
	const action = await store.getPending(c, userId, actionId);
	if (!action) throw new BizError('待确认动作不存在', 404);
	if (action.status !== 'pending') throw new BizError('该动作已处理', 409);
	const cancelled = await store.cancelPending(c, userId, actionId);
	if (!cancelled) throw new BizError('该动作已处理或正在执行', 409);
	await trust.logDecision(c, {
		userId, source: 'confirm', action: action.toolName, decision: 'cancelled', reason: 'user_cancelled', detail: `#${actionId}`
	});
	return c.json(result.ok(null));
}));

// ---------- 配置 / 白名单 / 审计 ----------

app.get('/ai/agent/config', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const [config, whitelist, audit] = await Promise.all([
		store.getConfig(c, userId),
		store.listWhitelist(c, userId),
		store.listAudit(c, userId, 20)
	]);
	return c.json(result.ok({ config, whitelist, audit }));
}));

app.post('/ai/agent/config', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const params = await c.req.json();
	const inboundAddress = String(params?.inboundAddress || '').trim().toLowerCase();
	if (inboundAddress) {
		await assertOwnsAddress(c, userId, inboundAddress);
		const exists = await store.findConfigByInbound(c, inboundAddress);
		if (exists && Number(exists.userId) !== Number(userId)) {
			throw new BizError('该专用地址已被其他账号占用', 409);
		}
	}
	const config = await store.saveConfig(c, userId, {
		enabled: params?.enabled === true || Number(params?.enabled) === 1,
		inboundAddress
	});
	await trust.logDecision(c, {
		userId, source: 'config', action: 'save_config', decision: 'approved',
		reason: config.enabled ? 'enabled' : 'disabled', detail: inboundAddress
	});
	return c.json(result.ok(config));
}));

app.post('/ai/agent/trusted/add', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const params = await c.req.json();
	await store.addWhitelist(c, userId, params?.email, params?.note);
	return c.json(result.ok(await store.listWhitelist(c, userId)));
}));

app.post('/ai/agent/trusted/delete', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const params = await c.req.json();
	await store.removeWhitelist(c, userId, params?.email);
	return c.json(result.ok(await store.listWhitelist(c, userId)));
}));

app.get('/ai/agent/audit', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	return c.json(result.ok(await store.listAudit(c, userId, Number(c.req.query('limit')) || 50)));
}));

// ---------- 记忆 ----------

app.get('/ai/memory', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	return c.json(result.ok(await store.listMemory(c, userId)));
}));

app.post('/ai/memory/save', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const params = await c.req.json();
	await store.upsertMemory(c, userId, {
		scope: params?.scope,
		key: params?.key,
		value: params?.value,
		source: 'manual'
	});
	return c.json(result.ok(await store.listMemory(c, userId)));
}));

app.post('/ai/memory/delete', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const params = await c.req.json();
	await store.deleteMemory(c, userId, params?.memoryId);
	return c.json(result.ok(await store.listMemory(c, userId)));
}));

// ---------- 定时任务 ----------

app.get('/ai/schedules', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	return c.json(result.ok(await store.listSchedules(c, userId)));
}));

app.post('/ai/schedules/save', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const params = await c.req.json();
	const instruction = String(params?.instruction || '').trim();
	if (!instruction) throw new BizError('任务指令不能为空', 400);
	const scheduleId = await store.saveSchedule(c, userId, {
		scheduleId: params?.scheduleId,
		name: params?.name,
		kind: params?.kind,
		atHour: params?.atHour,
		dayOfWeek: params?.dayOfWeek,
		instruction,
		deliver: params?.deliver,
		enabled: params?.enabled
	});
	return c.json(result.ok({ scheduleId }));
}));

app.post('/ai/schedules/delete', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const params = await c.req.json();
	await store.deleteSchedule(c, userId, params?.scheduleId);
	return c.json(result.ok(null));
}));

app.get('/ai/reports', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	return c.json(result.ok(await store.listReports(c, userId, Number(c.req.query('limit')) || 30)));
}));

app.post('/ai/reports/read', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const params = await c.req.json();
	await store.markReportRead(c, userId, params?.reportId);
	return c.json(result.ok(null));
}));

// ---------- 出站 MCP 服务器 ----------

app.get('/ai/mcp/servers', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	return c.json(result.ok(await store.listServers(c, userId)));
}));

app.post('/ai/mcp/servers/save', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const params = await c.req.json();
	const url = String(params?.url || '').trim();
	if (!/^https:\/\//i.test(url)) throw new BizError('MCP 服务器地址必须是 https://', 400);
	if (isPrivateUrl(url)) throw new BizError('MCP 服务器地址不允许内网地址', 400);
	const authValue = params?.authValue ? await encryptSecret(c, params.authValue) : '';
	const serverId = await store.saveServer(c, userId, {
		serverId: params?.serverId,
		name: params?.name,
		url,
		authHeader: params?.authHeader,
		authValue,
		enabled: params?.enabled
	});
	return c.json(result.ok({ serverId }));
}));

app.post('/ai/mcp/servers/delete', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const params = await c.req.json();
	await store.deleteServer(c, userId, params?.serverId);
	return c.json(result.ok(null));
}));

app.post('/ai/mcp/servers/test', wrap(async (c) => {
	const userId = userContext.getUserId(c);
	const params = await c.req.json();
	const raw = await store.getServer(c, userId, params?.serverId);
	if (!raw) throw new BizError('MCP 服务器不存在', 404);
	const tools = await listRemoteTools(c, raw);
	return c.json(result.ok({ count: tools.length, tools: tools.map(item => item.name) }));
}));
