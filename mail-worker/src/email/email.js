import PostalMime from 'postal-mime';
import emailService from '../service/email-service';
import accountService from '../service/account-service';
import settingService from '../service/setting-service';
import attService from '../service/att-service';
import constant from '../const/constant';
import fileUtils from '../utils/file-utils';
import { emailConst, isDel, settingConst } from '../const/entity-const';
import emailUtils from '../utils/email-utils';
import roleService from '../service/role-service';
import userService from '../service/user-service';
import telegramService from '../service/telegram-service';
import aiService, { classifyByRules } from '../service/ai-service';
import webhookService from '../service/webhook-service';
import pushService from '../service/push-service';
import fcmService from '../service/fcm-service';
import emailRules from '../utils/emailRules';
import {matchFilterRules} from '../utils/filter-rules';
import { classifyByBuiltinRules } from '../utils/builtin-rules';
import mailRuleService from '../service/mail-rule-service';
import { parseAuthResults, extractOtp } from '../utils/mail-security';
import { handleInboundMail } from '../agent/inbound.js';

export async function email(message, env, ctx) {

	try {

		const {
			receive,
			tgChatId,
			tgBotStatus,
			forwardStatus,
			forwardEmail,
			webhookStatus,
			webhookUrl,
			webhookRetry,
			webhookSecret,
			ruleEmail,
			ruleType,
			r2Domain,
			noRecipient,
			blackSubject,
			blackContent,
			blackFrom,
			aiCode,
			aiCodeFilter,
			aiClassifyMode,
			emailFilters
		} = await settingService.query({ env });

		if (receive === settingConst.receive.CLOSE) {
			message.setReject('Service suspended');
			return;
		}

		const reader = message.raw.getReader();
		const decoder = new TextDecoder();
		let content = '';

		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			content += decoder.decode(value, { stream: true });
		}
		content += decoder.decode();

		const email = await PostalMime.parse(content);


		// 黑名单 + 标准垃圾头/主题标记命中不再直接拒收：邮件照常入库并打垃圾标记，由用户在垃圾箱查看
		const blockFlag = checkBlock(blackSubject, blackContent, blackFrom, email) || isSpamByHeaders(email);

		const account = await accountService.selectByEmailIncludeDel({ env: env }, message.to);

		if (!account && noRecipient === settingConst.noRecipient.CLOSE) {
			message.setReject('Recipient not found');
			return;
		}

		let userRow = {}

		if (account) {
			 userRow = await userService.selectByIdIncludeDel({ env: env }, account.userId);
		}

		if (account && userRow.email !== env.admin) {

			let { banEmail, availDomain } = await roleService.selectByUserId({ env: env }, account.userId);

			if (!roleService.hasAvailDomainPerm(availDomain, message.to)) {
				message.setReject('The recipient is not authorized to use this domain.');
				return;
			}

			if(roleService.isBanEmail(banEmail, email.from.address)) {
				message.setReject('The recipient is disabled from receiving emails.');
				return;
			}

		}


		if (!email.to) {
			email.to = [{ address: message.to, name: emailUtils.getName(message.to)}]
		}

		// 去重放在 AI/规则/附件之前：重复投递不再浪费模型调用和分类扫描。
		// 空 Message-Id 不去重；SAVING 说明上次已入库但未收尾，直接收尾旧行。
		if (email.messageId) {
			const dup = await env.db.prepare(
				'SELECT email_id, status FROM email WHERE message_id = ? AND to_email = ? AND type = 0 AND status IN (?, ?, ?) LIMIT 1'
			).bind(
				email.messageId,
				message.to,
				emailConst.status.RECEIVE,
				emailConst.status.NOONE,
				emailConst.status.SAVING
			).first();
			if (dup) {
				if (dup.status === emailConst.status.SAVING) {
					await emailService.completeReceive(
						{ env },
						account ? emailConst.status.RECEIVE : emailConst.status.NOONE,
						dup.email_id
					);
					console.log(`[dedup] completed stale saving row: messageId=${email.messageId} existingEmailId=${dup.email_id}`);
				}
				console.log(`[dedup] duplicate inbound dropped: messageId=${email.messageId} to=${message.to} existingEmailId=${dup.email_id}`);
				return;
			}
		}

		const toName = email.to.find(item => item.address === message.to)?.name || '';
		const auth = parseAuthResults(email.headers);
		const otp = extractOtp(email);
		const header = name => (email.headers || []).find(item => String(item.key).toLowerCase() === name)?.value || '';
		// 本地正则已命中标准格式（紧邻「验证码/verification code」的 4-8 位数字）时不调模型：
		// 收信是内联热路径，每封都发一次 6k 字正文给 AI 既慢又烧额度；未命中才让 AI 兜底异形格式。
		const code = otp.code || await aiService.extractCode({ env }, email, { aiCode, aiCodeFilter });
		// 默认只跑本地规则；只有显式开启自动 AI 才在收信链路里调用模型
		// 用户过滤器优先于内置规则与 AI/本地分类；垃圾标记仍最高优先。
		// 注意：AI/本地规则要的是扁平字段，不能直接传 PostalMime 原始对象，
		// 否则 name/sendEmail 恒为 undefined，社交平台与 noreply 判断永远不会成立。
		const classifyInput = {
			name: email.from?.name || '',
			sendEmail: email.from?.address || '',
			subject: email.subject || '',
			text: email.text || ''
		};
		const filterCategory = matchFilterRules(email, emailFilters);
		const learnedCategory = account
			? await mailRuleService.categoryFor(env, account.userId, email.from?.address, email.subject)
			: '';
		const builtinCategory = classifyByBuiltinRules(email);
		const category = blockFlag ? 'spam' : learnedCategory || filterCategory || builtinCategory || (aiClassifyMode === 'auto'
			? await aiService.classifyEmail({ env }, classifyInput)
			: classifyByRules(classifyInput));

		const params = {
			toEmail: message.to,
			toName: toName,
			sendEmail: email.from.address,
			name: email.from.name || emailUtils.getName(email.from.address),
			subject: email.subject,
			code,
			authSpf: auth.spf,
			authDmarc: auth.dmarc,
			otpLink: otp.link,
			listUnsubscribe: header('list-unsubscribe'),
			listUnsubscribePost: header('list-unsubscribe-post'),
			content: email.html,
			text: email.text,
			cc: email.cc ? JSON.stringify(email.cc) : '[]',
			bcc: email.bcc ? JSON.stringify(email.bcc) : '[]',
			recipient: JSON.stringify(email.to),
			inReplyTo: email.inReplyTo,
			relation: email.references,
			messageId: email.messageId,
			userId: account ? account.userId : 0,
			accountId: account ? account.accountId : 0,
			isDel: isDel.DELETE,
			spam: blockFlag || category === 'spam' ? 1 : 0,
			category,
			status: emailConst.status.SAVING
		};

		const attachments = [];
		const cidAttachments = [];

		for (let item of email.attachments) {
			let attachment = { ...item };
			attachment.key = constant.ATTACHMENT_PREFIX + await fileUtils.getBuffHash(attachment.content) + fileUtils.getExtFileName(item.filename);
			attachment.size = item.content.length ?? item.content.byteLength;
			attachments.push(attachment);
			if (attachment.contentId) {
				cidAttachments.push(attachment);
			}
		}

		let emailRow = await emailService.receive({ env }, params, cidAttachments, r2Domain);


		attachments.forEach(attachment => {
			attachment.emailId = emailRow.emailId;
			attachment.userId = emailRow.userId;
			attachment.accountId = emailRow.accountId;
		});

		try {
			if (attachments.length > 0) {
				await attService.addAtt({ env }, attachments);
			}
		} catch (e) {
			console.error(e);
			ctx.waitUntil(
				telegramService.sendAlert(
					{ env },
					`⚠️ otsmail 附件保存失败\nto=${String(message.to || '').slice(0, 80)}\n${String(e?.message || e).slice(0, 300)}`
				).catch(() => {})
			);
		}

		emailRow = await emailService.completeReceive({ env }, account ? emailConst.status.RECEIVE : emailConst.status.NOONE, emailRow.emailId);
		// 入站 agent：只有「专用地址 + 白名单发件人 + SPF/DMARC 通过」才会建 run，
		// 校验失败只写审计日志；整个过程异步执行，不阻塞收信。
		ctx.waitUntil(
			handleInboundMail({ env, emailRow, parsedEmail: email, auth })
				.catch(e => console.error('agent inbound failed: ', e))
		);
		// Real-time SSE only needs the latest id; the client refreshes counts/list.
		await env.kv?.put(`email:last:${emailRow.userId}`, String(emailRow.emailId), { expirationTtl: 86400 });
		if (env.EMAIL_HUB) {
			ctx.waitUntil(env.EMAIL_HUB.get(env.EMAIL_HUB.idFromName(String(emailRow.userId)))
				.fetch('https://email-hub/notify', {
					method: 'POST',
					body: JSON.stringify({
						type: 'email',
						emailId: emailRow.emailId,
						subject: params.subject,
						name: params.name,
						text: String(params.text || '').slice(0, 120)
					})
				})
				.catch(e => console.error('WebSocket notify failed: ', e)));
		}

		ctx.waitUntil(pushService.send({ env }, emailRow.userId, {
			title: params.subject || '新邮件',
			body: `${params.name || ''}${params.name ? ' · ' : ''}${String(params.text || '').slice(0, 80)}`,
			url: '/'
		}).catch(e => console.error('Web Push 失败: ', e)));

		// Android FCM：data-only 消息，失败不影响收信
		if (emailRow.userId) {
			ctx.waitUntil(fcmService.sendToUser({ env }, emailRow.userId, {
				emailId: emailRow.emailId,
				sender: params.sendEmail,
				name: params.name,
				subject: params.subject,
				snippet: String(params.text || '').slice(0, 200)
			}).catch(e => console.error('FCM 推送失败: ', e)));
		}


		if (ruleType === settingConst.ruleType.RULE) {

			const emails = ruleEmail.split(',');

			if (!emails.includes(message.to)) {
				return;
			}

		}

		//转发到TG（异步，失败不影响收信）
		if (tgBotStatus === settingConst.tgBotStatus.OPEN && tgChatId) {
			ctx.waitUntil(telegramService.sendEmailToBot({ env }, emailRow)
				.catch(e => console.error('TG 转发失败:', e)));
		}

		//转发到其他邮箱
					// N-02：Google/Gmail 来源邮件只 TG+保存，跳过 forward（不送 Outlook/QQ）
					// 判定主信号：message.to 命中 GMAIL_ROUTING_INBOX 即 Google 通道（§4.11 v1.3）
					const isGoogleSourced = emailRules.isGoogleSourcedEmail(email, env, message.to);

				// N-02 诊断日志：默认关闭（每封信一条日志含发件人明文，属 PII 且按量计费），排障时置 N02_DEBUG=1 打开
				{
					const n02Debug = String(env && env.N02_DEBUG || '').toLowerCase();
					if (n02Debug === '1' || n02Debug === 'true') {
						const _from = (email && email.from && email.from.address) || '';
						const _hs = (email && Array.isArray(email.headers)) ? email.headers : [];
						const _sig = _hs.filter(h => ['x-gm-original-from','x-google-smtp-source','x-google-original-from'].includes((h.key||'').toLowerCase()))
							.map(h => `${h.key}=${String(h.value||'').slice(0,60)}`).join(' | ');
						console.log(`[N-02] to=${message.to} from=${_from} flag=${env && env.SKIP_FORWARD_GMAIL_FORWARDED} toEmailRouting=${(env && env.GMAIL_ROUTING_INBOX)||'gmail@example.com'} isGoogleSourced=${isGoogleSourced} sig=[${_sig}]`);
					}
				}

				if (forwardStatus === settingConst.forwardStatus.OPEN && forwardEmail && !isGoogleSourced) {

					const emails = forwardEmail.split(',');

					ctx.waitUntil(Promise.all(emails.map(async email => {

						try {
							await message.forward(email);
						} catch (e) {
							console.error(`转发邮箱 ${email} 失败：`, e);
						}

					})));

				}

		//转发到 Webhook（异步，失败不影响收信）
		if (webhookStatus === settingConst.webhookStatus.OPEN && webhookUrl) {
			ctx.waitUntil(webhookService.sendEmail({ env }, emailRow, webhookUrl, webhookRetry, webhookSecret)
				.catch(e => console.error('Webhook 转发失败:', e)));
		}

	} catch (e) {
		console.error('邮件接收异常: ', e);
		try {
			ctx.waitUntil(
				telegramService.sendAlert(
					{ env },
					`⚠️ otsmail 收信失败\nto=${String(message.to || '').slice(0, 80)}\n${String(e?.message || e).slice(0, 300)}`
				).catch(() => {})
			);
		} catch (alertError) {
			console.error('send alert failed', alertError);
		}
		throw e
	}
}

/**
 * 垃圾邮件判定（纯函数，便于自测）：
 * 1. 标准反垃圾头：X-Spam-Status: Yes / X-Spam-Flag: YES / X-Spam-Score >= 5 / X-Spam-Level 五星以上
 * 2. 主题标记：[SPAM] / ***SPAM*** / [垃圾邮件]
 * 管理后台的黑/白名单仍走 checkBlock()，两者取并集。
 */
export function isSpamByHeaders(email) {
	const headers = Array.isArray(email?.headers) ? email.headers : [];
	const get = key => {
		const row = headers.find(h => String(h.key || '').toLowerCase() === key);
		return String(row?.value || '').trim();
	};

	if (/^yes\b/i.test(get('x-spam-status'))) return true;
	if (/^yes$/i.test(get('x-spam-flag'))) return true;

	const score = Number.parseFloat(get('x-spam-score'));
	if (Number.isFinite(score) && score >= 5) return true;

	const stars = (get('x-spam-level').match(/\*/g) || []).length;
	if (stars >= 5) return true;

	const subject = String(email?.subject || '');
	return /\[spam\]|\*\*\*spam\*\*\*|\[垃圾邮件\]/i.test(subject);
}

function checkBlock(blackSubjectStr, blackContentStr, blackFromStr, email) {

	const blackFromList = blackFromStr ? blackFromStr.split(',') : []
	const blackContentList = blackContentStr ? blackContentStr.split(',') : []
	const blackSubjectList = blackSubjectStr ? blackSubjectStr.split(',') : []

	for (const blackSubject of blackSubjectList) {
		if (email.subject?.includes(blackSubject)) {
			return true
		}
	}

	for (const blackContent of blackContentList) {
		if (email.html?.includes(blackContent) || email.text?.includes(blackContent)) {
			return true
		}
	}

	for (const blackFrom of blackFromList) {
		if (email.from.address === blackFrom || emailUtils.getDomain(email.from.address) === blackFrom) {
			return true
		}
	}

	return false

}
