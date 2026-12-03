/**
 * 出站 MCP 客户端
 *
 * 让站内 AI 反向连接外部 MCP 服务器（日历、GitHub 等），把远端工具挂进 agent 工具目录。
 * 远端工具无法判断副作用，一律按 write 处理：只生成待确认动作，不在模型回合里直接执行。
 *
 * 协议：MCP Streamable HTTP（JSON-RPC 2.0，兼容 SSE 响应）
 */
import * as store from './store.js';
import { decryptSecret } from './crypto-box.js';
import { isPrivateUrl } from '../utils/url-safety.js';

const PROTOCOL_VERSION = '2025-06-18';
const CLIENT_INFO = { name: 'otsmail-agent', version: '1.0.0' };
const TIMEOUT_MS = 15000;
const MAX_TOOLS_PER_SERVER = 20;
const MAX_SERVERS = 3;
const MAX_RESULT_CHARS = 8000;

function assertServerUrl(url) {
	const text = String(url || '').trim();
	if (!/^https:\/\//i.test(text)) {
		throw new Error('MCP 服务器地址必须是 https://');
	}
	if (isPrivateUrl(text)) {
		throw new Error('MCP 服务器地址不允许内网地址');
	}
	return text;
}

// Streamable HTTP 可能返回 application/json，也可能返回 text/event-stream；两种都要能解析
function parseRpcBody(contentType, text) {
	if (!text) return null;
	if (String(contentType || '').includes('text/event-stream') || /^\s*data:/m.test(text)) {
		const lines = String(text).split(/\r?\n/);
		let last = null;
		for (const line of lines) {
			const trimmed = line.trim();
			if (!trimmed.startsWith('data:')) continue;
			const payload = trimmed.slice(5).trim();
			if (!payload || payload === '[DONE]') continue;
			try {
				last = JSON.parse(payload);
			} catch (e) {
				// 忽略非 JSON 事件
			}
		}
		return last;
	}
	try {
		return JSON.parse(text);
	} catch (e) {
		return null;
	}
}

async function openSession(c, server) {
	const url = assertServerUrl(server.url);
	const headers = {
		'Content-Type': 'application/json',
		Accept: 'application/json, text/event-stream'
	};
	if (server.auth_header) {
		let value = '';
		try {
			value = await decryptSecret(c, server.auth_value);
		} catch (e) {
			value = '';
		}
		if (value) headers[server.auth_header] = value;
	}
	return { url, headers, sessionId: '' };
}

async function rpc(c, session, method, params, id) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
	try {
		const headers = { ...session.headers };
		if (session.sessionId) headers['Mcp-Session-Id'] = session.sessionId;
		const response = await fetch(session.url, {
			method: 'POST',
			headers,
			body: JSON.stringify({ jsonrpc: '2.0', id, method, params: params || {} }),
			signal: controller.signal
		});
		const nextSession = response.headers.get('Mcp-Session-Id');
		if (nextSession) session.sessionId = nextSession;
		const text = await response.text();
		if (!response.ok) {
			throw new Error(`MCP HTTP ${response.status}: ${text.slice(0, 200)}`);
		}
		const body = parseRpcBody(response.headers.get('Content-Type'), text);
		if (body?.error) {
			throw new Error(body.error.message || 'MCP 调用失败');
		}
		return body?.result ?? null;
	} finally {
		clearTimeout(timer);
	}
}

async function notify(c, session, method, params) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
	try {
		const headers = { ...session.headers };
		if (session.sessionId) headers['Mcp-Session-Id'] = session.sessionId;
		await fetch(session.url, {
			method: 'POST',
			headers,
			body: JSON.stringify({ jsonrpc: '2.0', method, params: params || {} }),
			signal: controller.signal
		});
	} catch (e) {
		// 通知失败不影响后续 tools/list
	} finally {
		clearTimeout(timer);
	}
}

async function initialize(c, session) {
	const result = await rpc(c, session, 'initialize', {
		protocolVersion: PROTOCOL_VERSION,
		capabilities: {},
		clientInfo: CLIENT_INFO
	}, 1);
	await notify(c, session, 'notifications/initialized', {});
	return result;
}

export async function listRemoteTools(c, server) {
	const session = await openSession(c, server);
	await initialize(c, session);
	const result = await rpc(c, session, 'tools/list', {}, 2);
	const list = Array.isArray(result?.tools) ? result.tools : [];
	return list.slice(0, MAX_TOOLS_PER_SERVER).map(tool => ({
		name: String(tool.name || ''),
		description: String(tool.description || ''),
		inputSchema: tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : { type: 'object', properties: {} }
	})).filter(tool => tool.name);
}

function flattenResult(result) {
	if (!result) return '';
	const parts = Array.isArray(result.content) ? result.content : [];
	const text = parts
		.filter(item => item && (item.type === 'text' ? true : !!item.text))
		.map(item => item.text || '')
		.filter(Boolean)
		.join('\n');
	const fallback = text || JSON.stringify(result);
	return fallback.length > MAX_RESULT_CHARS ? fallback.slice(0, MAX_RESULT_CHARS) + '\n…(truncated)' : fallback;
}

export async function callRemoteTool(c, server, toolName, args = {}) {
	const session = await openSession(c, server);
	await initialize(c, session);
	const result = await rpc(c, session, 'tools/call', {
		name: String(toolName),
		arguments: args || {}
	}, 3);
	return flattenResult(result);
}

function safeToolName(name) {
	return String(name || '').replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 60);
}

/**
 * 远端工具的风险固定为 write。
 *
 * MCP 服务器自报的 readOnlyHint 无法验证来源与真实副作用，不能作为免确认依据；
 * 只有本站能验证来源的动作（站内聊天、白名单入站邮件、用户自建定时任务）才走执行闸门。
 * 远端工具一律先生成待确认动作，用户点确认后才真正调用。
 */
export function buildRemoteToolEntry(server, tool, invoke) {
	return {
		name: `mcp__${server.serverId}__${safeToolName(tool.name)}`,
		description: `[${server.name}] ${tool.description || tool.name}`,
		risk: 'write',
		untrustedOutput: true,
		remote: true,
		jsonSchema: tool.inputSchema,
		handler: invoke
	};
}

/**
 * 把用户启用的外部 MCP 服务器展开成 agent 工具项。
 * 远端工具风险固定为 write：确认页会列出参数，用户点确认才真正调用。
 */
export async function buildRemoteToolEntries(c, userId) {
	let servers = [];
	try {
		servers = await store.listServers(c, userId);
	} catch (e) {
		return [];
	}
	const enabled = servers.filter(item => item.enabled === 1).slice(0, MAX_SERVERS);
	const entries = [];
	for (const server of enabled) {
		const raw = await store.getServer(c, userId, server.serverId);
		if (!raw) continue;
		let tools = [];
		try {
			tools = await listRemoteTools(c, raw);
		} catch (e) {
			console.warn('MCP tools/list failed', { serverId: server.serverId, message: e?.message });
			continue;
		}
		for (const tool of tools) {
			entries.push(buildRemoteToolEntry(server, tool, async (args) => {
				const text = await callRemoteTool(c, raw, tool.name, args);
				return { server: server.name, tool: tool.name, content: text };
			}));
		}
	}
	return entries;
}

/**
 * 确认阶段按工具名执行远端工具：mcp__<serverId>__<safeToolName>
 * 名字里的工具名经过安全字符过滤，所以重新 tools/list 反查原始名称。
 */
export async function executeRemoteToolByName(c, userId, name, args = {}) {
	const matched = /^mcp__(\d+)__(.+)$/.exec(String(name || ''));
	if (!matched) throw new Error('远程 MCP 工具名不合法');
	const raw = await store.getServer(c, userId, Number(matched[1]));
	if (!raw) throw new Error('MCP 服务器不存在');
	const tools = await listRemoteTools(c, raw);
	const target = tools.find(tool => safeToolName(tool.name) === matched[2]);
	if (!target) throw new Error('MCP 工具不存在或已变更');
	const content = await callRemoteTool(c, raw, target.name, args);
	return { server: raw.name, tool: target.name, content };
}

export default { listRemoteTools, callRemoteTool, buildRemoteToolEntries, executeRemoteToolByName };
