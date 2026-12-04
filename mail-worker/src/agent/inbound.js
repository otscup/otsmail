/**
 * 入站邮件触发 agent
 *
 * 判定全部在代码层完成：
 * 1. 收件地址必须精确等于该用户配置的专用地址
 * 2. 发件地址必须在用户白名单内（精确匹配）
 * 3. SPF 或 DMARC 通过，且认证域与 From 域对齐（SPF 看 smtp.mailfrom，DMARC 看 header.from）
 * 任一条不满足 → 只记审计日志，不建 run、不调用模型。
 *
 * 通过后：邮件正文（纯文本）作为本次运行的指令，来源固定 inbound_mail；
 * 运行中所有写动作仍然进入待确认队列，不会因为一封邮件就自动发信/删信。
 */
import * as store from './store.js';
import * as trust from './trust.js';
import emailUtils from '../utils/email-utils.js';

const MAX_INSTRUCTION_CHARS = 4000;

function plainBody(parsedEmail) {
	const text = String(parsedEmail?.text || '').trim();
	if (text) return text;
	const html = String(parsedEmail?.html || '');
	return emailUtils.htmlToText(html) || '';
}

export async function handleInboundMail({ env, emailRow, parsedEmail, auth }) {
	const c = { env };
	const toAddress = String(emailRow?.toEmail || parsedEmail?.to?.[0]?.address || '').trim().toLowerCase();
	if (!toAddress) return;

	let config = null;
	try {
		config = await store.findConfigByInbound(c, toAddress);
	} catch (e) {
		// 迁移未执行时静默跳过，不能影响收信主链路
		return;
	}
	if (!config) return;

	const fromAddress = String(emailRow?.sendEmail || parsedEmail?.from?.address || '').trim().toLowerCase();
	let whitelist = [];
	try {
		whitelist = await store.listWhitelist(c, config.userId);
	} catch (e) {
		whitelist = [];
	}

	const verdict = trust.evaluateInboundTrust({
		toAddress,
		fromAddress,
		config,
		whitelist,
		auth: {
			spf: emailRow?.authSpf || auth?.spf,
			dmarc: emailRow?.authDmarc || auth?.dmarc,
			// 域对齐信息不落库，只在本轮收信解析里透传
			smtpMailfrom: auth?.smtpMailfrom || '',
			headerFrom: auth?.headerFrom || ''
		}
	});

	if (!verdict.trusted) {
		await trust.logDecision(c, {
			userId: config.userId,
			source: trust.TRUST_SOURCE.INBOUND_MAIL,
			action: 'trigger',
			decision: 'rejected',
			reason: verdict.reason,
			detail: `from=${fromAddress} to=${toAddress} messageId=${emailRow?.messageId || ''}`
		});
		return;
	}

	const instruction = plainBody(parsedEmail).slice(0, MAX_INSTRUCTION_CHARS);
	if (!instruction.trim()) {
		await trust.logDecision(c, {
			userId: config.userId,
			source: trust.TRUST_SOURCE.INBOUND_MAIL,
			action: 'trigger',
			decision: 'rejected',
			reason: 'empty_body'
		});
		return;
	}

	const runId = 'agent_mail_' + trust.randomHex(16);
	try {
		// 收信链路只做校验与入队：真正调用模型放到 cron 的 queued 队列里执行，
		// 避免 Email Worker 里跑长任务（多次模型调用）超时或阻塞收信。
		await store.createRun(c, {
			runId,
			userId: config.userId,
			source: trust.TRUST_SOURCE.INBOUND_MAIL,
			instruction,
			status: 'queued'
		});
		await trust.logDecision(c, {
			userId: config.userId,
			source: trust.TRUST_SOURCE.INBOUND_MAIL,
			action: 'trigger',
			decision: 'accepted',
			reason: 'queued',
			detail: `from=${fromAddress} run=${runId}`
		});
	} catch (e) {
		console.error('inbound agent enqueue failed', { runId, message: e?.message });
	}
}

export default { handleInboundMail };
