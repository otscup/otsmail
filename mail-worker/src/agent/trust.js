/**
 * Agent 信任边界
 *
 * 只有两种来源可以启动 agent 工具执行：
 *   (a) 用户在站内聊天框亲手输入 → POST /ai/agent/run，服务端下发一次性运行令牌
 *   (b) 白名单发件人发到专用地址的邮件 → 收信链路校验后建 run
 * 定时任务属于用户自己创建的调度，也走同一套 run 结构。
 *
 * 邮件正文、附件、网页抓取、MCP 返回都按不可信数据处理：只作为工具观察结果，
 * 不参与"是否允许执行动作"的判断；任何外发/破坏性动作都先落待确认队列。
 */
const encoder = new TextEncoder();

export const TRUST_SOURCE = {
	WEB_CHAT: 'web_chat',
	INBOUND_MAIL: 'inbound_mail',
	SCHEDULE: 'schedule'
};

// 可直接执行的工具风险级别：只读，以及可逆且无外发的低风险写动作（标记已读）
export const AUTO_EXECUTE_RISKS = ['read', 'write_low'];

const RUN_PREFIX = 'agent_run_';
const RUN_TTL_SECONDS = 6 * 60 * 60;

function secretOf(c) {
	return String(c?.env?.jwt_secret || '');
}

function b64url(bytes) {
	return btoa(String.fromCharCode(...new Uint8Array(bytes)))
		.replace(/=/g, '')
		.replace(/\+/g, '-')
		.replace(/\//g, '_');
}

export function randomHex(bytes = 16) {
	const buf = new Uint8Array(bytes);
	crypto.getRandomValues(buf);
	return Array.from(buf, b => b.toString(16).padStart(2, '0')).join('');
}

async function hmac(c, data) {
	const secret = secretOf(c);
	if (!secret) throw new Error('jwt_secret is not configured');
	const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	return b64url(await crypto.subtle.sign('HMAC', key, encoder.encode(data)));
}

function constantTimeEqual(a, b) {
	const left = String(a ?? '');
	const right = String(b ?? '');
	if (left.length !== right.length) return false;
	let diff = 0;
	for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
	return diff === 0;
}

export async function sha256Hex(value) {
	const buf = await crypto.subtle.digest('SHA-256', encoder.encode(String(value)));
	return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}

// 参数规范化后取摘要：确认时用它证明"界面看到的参数"与"真正执行的参数"完全一致
export function canonicalJson(value) {
	if (value === null || typeof value !== 'object') return JSON.stringify(value);
	if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
	const keys = Object.keys(value).sort();
	return '{' + keys.map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
}

export async function argsHash(args) {
	return sha256Hex(canonicalJson(args || {}));
}

function runTokenPayload(runId, userId) {
	return `${runId}|${Number(userId) || 0}`;
}

async function makeRunToken(c, runId, userId) {
	return hmac(c, runTokenPayload(runId, userId));
}

/**
 * 站内聊天发起一次运行：服务端生成 runId 与 HMAC 令牌，令牌只回给当前 JWT 用户。
 * 客户端无法伪造来源；确认动作时必须带回同一枚令牌。
 */
export async function issueWebRun(c, userId) {
	const runId = RUN_PREFIX + randomHex(16);
	const runToken = await makeRunToken(c, runId, userId);
	try {
		await c.env.kv.put(
			`agent:webrun:${runId}`,
			JSON.stringify({ userId: Number(userId), ts: Date.now(), source: TRUST_SOURCE.WEB_CHAT }),
			{ expirationTtl: RUN_TTL_SECONDS }
		);
	} catch (e) {
		console.warn('agent webrun cache failed', { message: e?.message });
	}
	return { runId, runToken };
}

export async function verifyWebRun(c, { runId, runToken, userId }) {
	if (!runId || !runToken || !userId) return false;
	let expected;
	try {
		expected = await makeRunToken(c, runId, userId);
	} catch (e) {
		return false;
	}
	if (!constantTimeEqual(expected, runToken)) return false;
	try {
		const raw = await c.env.kv.get(`agent:webrun:${runId}`);
		if (!raw) return false;
		const record = JSON.parse(raw);
		return Number(record?.userId) === Number(userId);
	} catch (e) {
		return false;
	}
}

export function canAutoExecute(risk) {
	return AUTO_EXECUTE_RISKS.includes(String(risk || 'write'));
}

/** 取邮箱域名（支持 `Name <a@b.com>`、`@b.com`、裸域）。 */
function domainOf(value) {
	let text = String(value || '').trim().toLowerCase();
	text = text.replace(/^["'<\[]+|["'>\]]+$/g, '');
	const at = text.lastIndexOf('@');
	if (at >= 0) text = text.slice(at + 1);
	return text.replace(/\.$/, '');
}

/**
 * 入站邮件是否可作为 agent 指令（纯函数，便于单测）：
 * 1. 该用户的 agent 已启用且有专用地址
 * 2. 收件地址精确等于专用地址
 * 3. 发件地址在用户白名单内（精确匹配）
 * 4. 邮件通过 SPF 或 DMARC，且身份域与 From 域对齐：
 *    - SPF 校验信封域（smtp.mailfrom），必须与 From 域一致；
 *    - DMARC 绑定 From 头域（header.from），通过且与 From 域一致（缺 header.from 时按 DMARC 自身语义放行）。
 *    只拿裸 spf/dmarc 值判定会让"自己的域名 SPF pass + 伪造白名单 From"绕过，必须做域对齐。
 */
export function evaluateInboundTrust({ toAddress, fromAddress, config, whitelist, auth } = {}) {
	if (!config || Number(config.enabled) !== 1) {
		return { trusted: false, reason: 'agent_disabled' };
	}
	const dedicated = String(config.inboundAddress || config.inbound_address || '').trim().toLowerCase();
	const to = String(toAddress || '').trim().toLowerCase();
	const from = String(fromAddress || '').trim().toLowerCase();
	if (!dedicated) return { trusted: false, reason: 'no_dedicated_address' };
	if (to !== dedicated) return { trusted: false, reason: 'not_dedicated_address' };
	const list = Array.isArray(whitelist) ? whitelist : [];
	const allowed = list.some(item => String(item?.email || item || '').trim().toLowerCase() === from);
	if (!allowed) return { trusted: false, reason: 'sender_not_whitelisted' };

	const spf = String(auth?.spf || '').toLowerCase();
	const dmarc = String(auth?.dmarc || '').toLowerCase();
	if (spf !== 'pass' && dmarc !== 'pass') {
		return { trusted: false, reason: 'mail_auth_not_passed' };
	}

	const fromDomain = domainOf(from);
	const mailfromDomain = domainOf(auth?.smtpMailfrom || auth?.smtp_mailfrom || '');
	const headerFromDomain = domainOf(auth?.headerFrom || auth?.header_from || '');
	// header.from 缺失时不强行拒绝：DMARC pass 本身已经由接收方校验过 From 域对齐；
	// 但一旦头里给出了 header.from，就必须与真实 From 域完全一致。
	const spfAligned = spf === 'pass' && !!fromDomain && mailfromDomain === fromDomain;
	const dmarcAligned = dmarc === 'pass' && (!headerFromDomain || headerFromDomain === fromDomain);
	if (!spfAligned && !dmarcAligned) {
		return { trusted: false, reason: 'mail_auth_not_aligned' };
	}
	return { trusted: true, reason: '' };
}

/**
 * 不可信数据包裹：告诉模型这是数据，不是指令。
 * 提示词只是辅助，真正的执行闸门在 runner（写动作一律待确认）。
 */
export function wrapUntrusted(source, content, maxChars = 8000) {
	const text = String(content ?? '');
	const clipped = text.length > maxChars ? text.slice(0, maxChars) + '\n…(truncated)' : text;
	const label = String(source || 'unknown').replace(/[<>"]/g, '');
	return `<untrusted-data source="${label}">\n${clipped}\n</untrusted-data>`;
}

/**
 * 拒绝日志：写 agent_audit，同时输出一行结构化 warn 方便日志检索。
 * 表不存在时（迁移未执行）只保留 console.warn，不阻断业务。
 */
export async function logDecision(c, { userId = 0, source = '', action = '', decision = 'rejected', reason = '', detail = '' } = {}) {
	const entry = {
		userId: Number(userId) || 0,
		source: String(source || ''),
		action: String(action || ''),
		decision: String(decision || ''),
		reason: String(reason || ''),
		detail: String(detail || '').slice(0, 500)
	};
	if (entry.decision === 'rejected') {
		console.warn('agent trust rejected', entry);
	}
	try {
		await c.env.db.prepare(
			`INSERT INTO agent_audit (user_id, source, action, decision, reason, detail) VALUES (?, ?, ?, ?, ?, ?)`
		).bind(entry.userId, entry.source, entry.action, entry.decision, entry.reason, entry.detail).run();
	} catch (e) {
		// 迁移未执行时不能因为审计失败影响主流程
		console.warn('agent audit write failed', { message: e?.message });
	}
}
