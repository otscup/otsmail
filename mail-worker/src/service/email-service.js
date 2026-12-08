import orm from '../entity/orm';
import email from '../entity/email';
import { attConst, emailConst, isDel, settingConst } from '../const/entity-const';
import { and, desc, eq, gt, inArray, notInArray, lt, count, asc, sql, ne, or, like, lte, gte } from 'drizzle-orm';
import { star } from '../entity/star';
import settingService from './setting-service';
import accountService from './account-service';
import BizError from '../error/biz-error';
import emailUtils from '../utils/email-utils';
import fileUtils from '../utils/file-utils';
import attService from './att-service';
import { parseHTML } from 'linkedom';
import userService from './user-service';
import roleService from './role-service';
import user from '../entity/user';
import starService from './star-service';
import dayjs from 'dayjs';
import kvConst from '../const/kv-const';
import { t } from '../i18n/i18n'
import { sanitizeHeaderValue } from '../utils/header-utils';
import domainUtils from '../utils/domain-uitls';
import account from "../entity/account";
import { att } from '../entity/att';
import telegramService from './telegram-service';
import r2Service from './r2-service';
import mailRuleService from './mail-rule-service';
import fcmService from './fcm-service';
import sendRouterService from './send-router-service';
import senderProviderConfig from './sender-provider-config';
import * as threadService from './thread-service';
const BULK_CHUNK = 50;
const MAX_HTML_BYTES = 1_200_000;
const MAX_TEXT_BYTES = 200_000;
const MAX_SEND_HTML_BYTES = 1_500_000;

function chunks(list, size = BULK_CHUNK) {
	const result = [];
	for (let i = 0; i < list.length; i += size) result.push(list.slice(i, i + size));
	return result;
}

// read/unread 内部按数组处理邮件 ID；调用方传字符串（单个或逗号分隔）时在这里统一转数组，
// 避免类型不对被 guard 静默跳过（MCP mark_read 曾因此调了接口却没标已读）。
function normalizeEmailIds(value) {
	const list = Array.isArray(value) ? value : String(value ?? '').split(',');
	return list.map(item => Number(String(item).trim())).filter(id => Number.isInteger(id) && id > 0);
}

function utf8Size(value) {
	return new TextEncoder().encode(String(value || '')).length;
}

function truncateUtf8(value, max, note) {
	const text = String(value || '');
	const bytes = new TextEncoder().encode(text);
	if (bytes.length <= max) return text;
	let end = max;
	while (end > 0 && (bytes[end] & 0xC0) === 0x80) end--;
	return new TextDecoder().decode(bytes.slice(0, end)) + note;
}

const emailService = {

	async list(c, params, userId) {

		let { emailId, type, accountId, size, timeSort, allReceive, text, searchType, startDate, endDate, mailbox, category, page, status } = params;

		size = Number(size);
		emailId = Number(emailId);
		timeSort = Number(timeSort);
		page = Number(page) || 0;
		accountId = Number(accountId);
		allReceive = Number(allReceive);

		if (size > 50) {
			size = 50;
		}

		if (!emailId) {

			if (timeSort) {
				emailId = 0;
			} else {
				emailId = 9999999999;
			}

		}

		if (isNaN(allReceive)) {
			let accountRow = await accountService.selectById(c, accountId);
			allReceive = accountRow.allReceive;
		}

		// 分类：unread 未读 / deleted 已删除 / spam 垃圾箱；缺省 inbox 即收件箱（排除垃圾与已删除）
		const mailboxCondition = category === 'spam' ? [eq(email.isDel, isDel.NORMAL), eq(email.spam, 1)] : mailbox === 'all' ? [eq(email.isDel, isDel.NORMAL)] : ({
			unread: [eq(email.isDel, isDel.NORMAL), eq(email.unread, emailConst.unread.UNREAD)],
			deleted: [eq(email.isDel, isDel.DELETE)],
			spam: [eq(email.isDel, isDel.NORMAL), eq(email.spam, 1)]
		}[mailbox] || [eq(email.isDel, isDel.NORMAL), eq(email.spam, 0)]);
		const categoryCondition = category && category !== 'spam' && category !== 'all' ? [eq(email.category, category)] : [];
		const statusCondition = status != null && status !== '' ? [eq(email.status, Number(status))] : [];

		// 回收站同时展示收到的和发出的邮件；其它分类沿用页面传入的 type
		const typeCondition = (mailbox === 'deleted' || mailbox === 'all') ? sql`1 = 1` : eq(email.type, type);
		const pageCondition = page > 0 ? sql`1 = 1` : (timeSort ? gt(email.emailId, emailId) : lt(email.emailId, emailId));

		// 搜索：text 非空时按 searchType 匹配单个字段，startDate/endDate 限定时间范围
		const searchConditions = [];

		if (text && String(text).trim()) {
			const keyword = '%' + String(text).trim() + '%';
			const fieldMap = {
				subject: sql`${email.subject} COLLATE NOCASE LIKE ${keyword}`,
				content: sql`${email.text} COLLATE NOCASE LIKE ${keyword}`,
				sender: sql`${email.name} COLLATE NOCASE LIKE ${keyword}`,
				senderAddress: sql`${email.sendEmail} COLLATE NOCASE LIKE ${keyword}`,
				recipientAddress: sql`${email.recipient} COLLATE NOCASE LIKE ${keyword}`
			};
			const all = or(...Object.values(fieldMap));
			searchConditions.push(searchType === 'all' ? all : (fieldMap[searchType] || fieldMap.subject));
		}

		if (startDate) {
			searchConditions.push(gte(email.createTime, startDate));
		}

		if (endDate) {
			searchConditions.push(lte(email.createTime, endDate));
		}

		const query = orm(c)
			.select({
				emailId: email.emailId,
				sendEmail: email.sendEmail,
				name: email.name,
				accountId: email.accountId,
				userId: email.userId,
				subject: email.subject,
				code: email.code,
				authSpf: email.authSpf,
				authDmarc: email.authDmarc,
				otpLink: email.otpLink,
				text: sql`substr(${email.text}, 1, 4000)`.as('text'),
				content: sql`substr(${email.content}, 1, 2000)`.as('content'),
				cc: email.cc,
				bcc: email.bcc,
				recipient: email.recipient,
				toEmail: email.toEmail,
				toName: email.toName,
				inReplyTo: email.inReplyTo,
				relation: email.relation,
				messageId: email.messageId,
				threadKey: email.threadKey,
				type: email.type,
				status: email.status,
				resendEmailId: email.resendEmailId,
				sendProvider: email.sendProvider,
				message: email.message,
				unread: email.unread,
				createTime: email.createTime,
				isDel: email.isDel,
				spam: email.spam,
				category: email.category,
				starId: star.starId
			})
			.from(email)
			.leftJoin(
				star,
				and(
					eq(star.emailId, email.emailId),
					eq(star.userId, userId)
				)
			).leftJoin(
				account,
				eq(account.accountId, email.accountId)
			)
			.where(
				and(
					allReceive ? eq(1,1) : eq(email.accountId, accountId),
					eq(email.userId, userId),
					pageCondition,
					typeCondition,
					...mailboxCondition,
					...categoryCondition,
					...statusCondition,
					eq(account.isDel, isDel.NORMAL),
					...searchConditions
				)
			);

		if (timeSort) {
			query.orderBy(asc(email.emailId));
		} else {
			query.orderBy(desc(email.emailId));
		}

		const listQuery = page > 0 ? query.limit(size).offset((page - 1) * size).all() : query.limit(size).all();

		// 简单筛选直接读计数表一行，不再 COUNT(*) 全表；带搜索、日期、状态或具体分类的组合
		// 无法由四个总数列精确表达，保持原 count(*) + KV 缓存路径。
		const counterColumn = this.totalCounterColumn({ text, startDate, endDate, status, category, mailbox, type });
		let totalQuery;
		if (counterColumn) {
			// 账号软删后列表不再展示其邮件，计数表必须 JOIN account.is_del=0 才能与 count(*) 对齐
			totalQuery = c.env.db.prepare(`
				SELECT COALESCE(SUM(ec.${counterColumn}), 0) AS total
				FROM email_count ec
				JOIN account a ON a.account_id = ec.account_id AND a.is_del = 0
				WHERE ec.user_id = ?${allReceive ? '' : ' AND ec.account_id = ?'}
			`).bind(...(allReceive ? [userId] : [userId, accountId])).first()
				.then(row => ({ total: Number(row?.total) || 0 }));
		} else {
			// 同一筛选的 total 跨分页复用 30 分钟；不发邮件通知、不改计数快照。
			const totalVersion = await this.totalCacheVersion(c, userId);
			const searchKey = `${encodeURIComponent(String(text || '').slice(0, 120))}:${searchType || ''}:${startDate || ''}:${endDate || ''}`;
			const totalCacheKey = `email:total:${userId}:${allReceive ? 1 : 0}:${accountId || 0}:${type ?? ''}:${mailbox || 'inbox'}:${category || 'all'}:${status || 0}:${timeSort ? 1 : 0}:${totalVersion}:${searchKey}`;
			const cachedTotal = await c.env.kv?.get(totalCacheKey);
			totalQuery = cachedTotal !== null && cachedTotal !== undefined
				? Promise.resolve({ total: Number(cachedTotal) })
				: orm(c).select({ total: count() }).from(email)
					.leftJoin(
						account,
						eq(account.accountId, email.accountId)
					)
					.where(
						and(
							allReceive ? eq(1,1) : eq(email.accountId, accountId),
							eq(email.userId, userId),
							typeCondition,
							...mailboxCondition,
							...categoryCondition,
							...statusCondition,
							eq(account.isDel, isDel.NORMAL),
							...searchConditions
						)
					).get().then(async row => {
						// 2–4 小时缓存 + 写事件版本失效；读/星标不会让总数回源。
						if (totalCacheKey) await c.env.kv?.put(totalCacheKey, String(row.total), { expirationTtl: 14400 });
						return row;
					});
		}

		const latestEmailQuery = orm(c).select({
			emailId: email.emailId,
			accountId: email.accountId,
			userId: email.userId
		}).from(email).where(
			and(
				allReceive ? eq(1,1) : eq(email.accountId, accountId),
				eq(email.userId, userId),
				eq(email.type, type),
				eq(email.isDel, isDel.NORMAL),
				eq(email.spam, 0)
			))
			.orderBy(desc(email.emailId)).limit(1).get();

		let [list, totalRow, latestEmail] = await Promise.all([listQuery, totalQuery, latestEmailQuery]);

		list = list.map(item => ({
			...item,
			isStar: item.starId != null ? 1 : 0
		}));


		await this.emailAddAtt(c, list);

		if (!latestEmail) {
			latestEmail = {
				emailId: 0,
				accountId: accountId,
				userId: userId,
			}
		}

		return { list, total: totalRow.total, latestEmail };
	},

	async delete(c, params, userId) {
		const { emailIds, forceSoftDelete } = params;
		const emailIdList = emailIds.split(',').map(Number);
		const { syncDelete } = await settingService.query(c);

		// forceSoftDelete：MCP 等自动化通道强制软删，忽略 syncDelete 的物理删除设置
		if (syncDelete === settingConst.syncDelete.OPEN && !forceSoftDelete) {
			const ownedIds = [];
			for (const chunk of chunks([...new Set(emailIdList)])) {
				const owned = await orm(c).select({ emailId: email.emailId }).from(email)
					.where(and(eq(email.userId, userId), inArray(email.emailId, chunk)))
					.all();
				ownedIds.push(...owned.map(row => row.emailId));
			}
			if (ownedIds.length) {
				await this.physicsDelete(c, { emailIds: ownedIds.join(',') });
			}
			return;
		}

		for (const chunk of chunks([...new Set(emailIdList)])) {
			const rows = await orm(c).select({
				emailId: email.emailId,
				userId: email.userId,
				threadKey: email.threadKey,
				type: email.type,
				isDel: email.isDel,
				spam: email.spam,
				unread: email.unread
			}).from(email)
				.where(and(eq(email.userId, userId), inArray(email.emailId, chunk)))
				.all();
			await orm(c).update(email).set({ isDel: isDel.DELETE }).where(
				and(
					eq(email.userId, userId),
					inArray(email.emailId, chunk)))
				.run();
			for (const row of rows) {
				await threadService.removeFromThread(c, row);
			}
		}
		await this.bumpTotalCache(c, userId);
	},

	async receive(c, params, cidAttList, r2domain) {
		params.content = this.imgReplace(params.content, cidAttList, r2domain)
		// D1 单行上限约 2MB；内联 base64 邮件超限时会导致整封邮件入库失败。
		params.content = truncateUtf8(params.content, MAX_HTML_BYTES,
			'<p style="margin:16px 0;color:#667085;font-size:12px">[正文过长，已截断；原始邮件超过系统存储上限]</p>');
		params.text = truncateUtf8(params.text, MAX_TEXT_BYTES,
			'\n\n[正文过长，已截断；原始邮件超过系统存储上限]');
		params.threadKey = await threadService.resolveThreadKey(c, params, params.userId);
		const row = await orm(c).insert(email).values({ ...params }).returning().get();
		await this.bumpTotalCache(c, params.userId);
		return row;
	},

	//邮件发送
	async send(c, params, userId) {

		let {
			accountId, //发送账号id
			name, //发件人名字
			sendType, //发件类型
			emailId, //邮件id，如果是回复邮件会带
			receiveEmail, //收件人邮箱
			text, //邮件纯文本
			content, //邮件内容
			subject, //邮件标题
			attachments = [], //附件
			cc = [], //抄送
			bcc = [] //密送
		} = params;

		//抄送/密送去空、去重，且不与主收件人重复
		cc = [...new Set(cc.filter(Boolean))].filter(item => !receiveEmail.includes(item));
		bcc = [...new Set(bcc.filter(Boolean))].filter(item => !receiveEmail.includes(item) && !cc.includes(item));
		const recipients = [...receiveEmail, ...cc, ...bcc];

		const setting = await settingService.query(c);
		const { r2Domain, send, domainList } = setting;

		let { imageDataList, html } = await attService.toImageUrlHtml(c, content);

		//判断是否关闭发件功能
		if (send === settingConst.send.CLOSE) {
			throw new BizError(t('disabledSend'), 403);
		}

		const userRow = await userService.selectById(c, userId);
		const roleRow = await roleService.selectById(c, userRow.type) || { sendCount: 0, sendType: 'ban' };

		//判断接收方是不是全部为站内邮箱
		const allInternal = recipients.every(email => {
			const domain = '@' + emailUtils.getDomain(email);
			return domainList.includes(domain);
		});

		if (c.env.admin !== userRow.email) {

			//发件被禁用
			if (roleRow.sendType === 'ban') {
				throw new BizError(t('bannedSend'), 403);
			}

			//发件被禁用
			if (roleRow.sendType === 'internal' && !allInternal) {
				throw new BizError(t('onlyInternalSend'), 403);
			}

		}

		//如果不是管理员，权限设置了发送次数
		if (c.env.admin !== userRow.email && roleRow.sendCount) {

			if (userRow.sendCount >= roleRow.sendCount) {
				if (roleRow.sendType === 'day') throw new BizError(t('daySendLimit'), 403);
				if (roleRow.sendType === 'count') throw new BizError(t('totalSendLimit'), 403);
			}

			if (userRow.sendCount + recipients.length > roleRow.sendCount) {
				if (roleRow.sendType === 'day') throw new BizError(t('daySendLack'), 403);
				if (roleRow.sendType === 'count') throw new BizError(t('totalSendLack'), 403);
			}

		}

		const accountRow = await accountService.selectById(c, accountId);

		if (!accountRow) {
			throw new BizError(t('senderAccountNotExist'));
		}

		if (accountRow.userId !== userId) {
			throw new BizError(t('sendEmailNotCurUser'));
		}

		if (c.env.admin !== userRow.email) {
			//用户没有这个域名的使用权限
			if(!roleService.hasAvailDomainPerm(roleRow.availDomain, accountRow.email)) {
				throw new BizError(t('noDomainPermSend'),403)
			}

			//所属用户组限制了发送域名，发件账号的域名必须在名单内
			if(!roleService.hasSendDomainPerm(roleRow.sendDomain, accountRow.email)) {
				throw new BizError(t('noSendDomainPerm'),403)
			}

		}

		const domain = emailUtils.getDomain(accountRow.email);
		const useCloudflareEmail = !!c.env.email;
		const hasProvider = senderProviderConfig.hasAnyConfigured(setting, domain);

		//如果接收方存在站外邮箱，又没有发信服务
		if (!useCloudflareEmail && !hasProvider && !allInternal) {
			throw new BizError(t('noSendProvider'));
		}

		//没有发件人名字自动截取
		if (!name) {
			name = emailUtils.getName(accountRow.email);
		}

		let emailRow = {
			messageId: null
		};

		//如果是回复邮件
		if (sendType === 'reply') {

			emailRow = await this.selectById(c, emailId, userId);

			if (!emailRow) {
				throw new BizError(t('notExistEmailReply'));
			}

		}

		let sendResult = {};

		//存在站外邮箱时，如果配置了 Cloudflare Email Service 就优先使用，否则走多渠道轮换
		const sendParams = {
			name,
			accountEmail: accountRow.email,
			receiveEmail,
			cc,
			bcc,
			subject,
			text,
			html,
			attachments: [...imageDataList, ...attachments],
			sendType,
			messageId: emailRow.messageId
		};

		// 附件数量必须在任何外部投递/入库之前校验，否则会“已发出去才报错”。
		if (imageDataList.length > 10) throw new BizError(t('imageAttLimit'));
		if (attachments?.length > 10) throw new BizError(t('attLimit'));
		if (utf8Size(html) > MAX_SEND_HTML_BYTES) throw new BizError(t('contentTooLarge'));

		// 配额先占后发：条件自增放在投递之前，避免并发请求都通过预检后各发一封造成超发。
		// 投递抛错时一律退回本次占额（不区分明确失败与超时）：超时后实际已投递会漏算额度，
		// 这里接受这点额度漏算，换取失败重试不被卡住。
		let quotaReserved = 0;
		if (roleRow.sendCount && roleRow.sendType !== 'internal') {
			const increased = await userService.incrUserSendCount(c, recipients.length, userId, roleRow.sendCount);
			if (!increased) {
				if (roleRow.sendType === 'day') throw new BizError(t('daySendLack'), 403);
				if (roleRow.sendType === 'count') throw new BizError(t('totalSendLack'), 403);
				throw new BizError(t('sendProviderUnavailable'), 403);
			}
			quotaReserved = recipients.length;
		}

		let sendProvider = '';
		let sendData;

		try {
			if (!allInternal) {

				if (useCloudflareEmail) {
					try {
						sendResult = await this.sendByCloudflareEmail(c, sendParams);
						sendProvider = 'cloudflare';
						if (sendResult?.error) {
							throw new Error(sendResult.error.message || 'Cloudflare Email failed');
						}
					} catch (e) {
						// 站外邮件不能因为单一通道故障丢失，Cloudflare 失败时回退到多渠道轮换
						console.error('Cloudflare Email failed, falling back to providers:', e);
						const routed = await sendRouterService.send(c, sendParams);
						sendResult = { data: { id: routed.id } };
						sendProvider = routed.provider;
					}
				} else {
					const routed = await sendRouterService.send(c, sendParams);
					sendResult = { data: { id: routed.id } };
					sendProvider = routed.provider;
				}

			}

			const { data, error } = sendResult;

			if (error) {
				throw new BizError(error.message);
			}
			sendData = data;
		} catch (e) {
			if (quotaReserved) {
				try {
					await userService.decrUserSendCount(c, quotaReserved, userId);
				} catch (rollbackError) {
					console.warn('send quota rollback failed (non-fatal):', rollbackError?.message);
				}
			}
			throw e;
		}

		imageDataList = imageDataList.map(item => ({...item, contentId: `<${item.contentId}>`}))

		//把图片标签cid标签切换会通用url
		html = this.imgReplace(html, imageDataList, r2Domain);

		//封装数据保存到数据库
		const emailData = {};
		emailData.sendEmail = accountRow.email;
		emailData.name = name;
		emailData.subject = subject;
		emailData.content = html;
		emailData.text = text;
		emailData.accountId = accountId;
		// shortcut: Cloudflare 只返回 queued 的 messageId，真实投递结果要靠事件订阅，先记 SENT
		emailData.status = emailConst.status.SENT;
		emailData.type = emailConst.type.SEND;
		emailData.userId = userId;
		emailData.resendEmailId = sendData?.id;
		emailData.sendProvider = sendProvider;

		const recipient = [];

		receiveEmail.forEach(item => {
			recipient.push({ address: item, name: '' });
		});

		emailData.recipient = JSON.stringify(recipient);
		emailData.cc = JSON.stringify(cc.map(address => ({ address, name: emailUtils.getName(address) })));
		emailData.bcc = JSON.stringify(bcc.map(address => ({ address, name: emailUtils.getName(address) })));

		if (sendType === 'reply') {
			emailData.inReplyTo = emailRow.messageId;
			emailData.relation = emailRow.messageId;
			// 优先复用父邮件的会话键；老邮件还没回填时按父邮件自身邮件头推导同一个根
			emailData.threadKey = emailRow.threadKey || await threadService.resolveThreadKey(c, {
				messageId: emailRow.messageId,
				inReplyTo: emailRow.inReplyTo,
				relation: emailRow.relation,
				subject: emailRow.subject || subject,
				sendEmail: emailRow.sendEmail,
				toEmail: emailRow.toEmail,
				recipient: emailRow.recipient,
				cc: emailRow.cc,
				createTime: emailRow.createTime
			}, userId);
		} else {
			emailData.threadKey = await threadService.resolveThreadKey(c, {
				subject,
				sendEmail: accountRow.email,
				recipient: emailData.recipient,
				cc: emailData.cc
			}, userId);
		}

		//保存到数据库并返回结果
		const emailResult = await orm(c).insert(email).values(emailData).returning().get();
		await this.bumpTotalCache(c, userId);

		//保存内嵌附件
		if (imageDataList.length > 0) {
			await attService.saveArticleAtt(c, imageDataList, userId, accountId, emailResult.emailId);
		}

		//保存普通附件
		if (attachments?.length > 0) {
			await attService.saveSendAtt(c, attachments, userId, accountId, emailResult.emailId);
		}

		const attList = await attService.selectByEmailIds(c, [emailResult.emailId]);
		emailResult.attList = attList;

		//如果全是站内接收方，直接写入数据库
		if (allInternal) {
			await this.HandleOnSiteEmail(c, recipients, emailResult, attList);
		}

		const dateStr = dayjs().format('YYYY-MM-DD');
		let daySendTotal = await c.env.kv.get(kvConst.SEND_DAY_COUNT + dateStr);

		//记录每天发件次数统计
		if (!daySendTotal) {
			await c.env.kv.put(kvConst.SEND_DAY_COUNT + dateStr, JSON.stringify(recipients.length), { expirationTtl: 60 * 60 * 24 });
		} else  {
			daySendTotal = Number(daySendTotal) + recipients.length
			await c.env.kv.put(kvConst.SEND_DAY_COUNT + dateStr, JSON.stringify(daySendTotal), { expirationTtl: 60 * 60 * 24 });
		}

		return [ emailResult ];
	},

	async sendByCloudflareEmail(c, params) {
		const sendForm = {
			from: { email: params.accountEmail, name: params.name },
			to: [...params.receiveEmail],
			subject: params.subject
		};

		if (params.text) {
			sendForm.text = params.text;
		}

		if (params.html) {
			sendForm.html = params.html;
		}

		if (params.cc?.length) {
			sendForm.cc = [...params.cc];
		}

		if (params.bcc?.length) {
			sendForm.bcc = [...params.bcc];
		}

		const attachments = await this.toCloudflareAttachments(params.attachments);
		if (attachments.length > 0) {
			sendForm.attachments = attachments;
		}

		if (params.sendType === 'reply' && params.messageId) {
			const messageId = sanitizeHeaderValue(params.messageId);
			sendForm.headers = {
				'in-reply-to': messageId,
				'references': messageId
			};
		}

		const result = await c.env.email.send(sendForm);

		return {
			data: {
				id: result.messageId
			}
		};
	},

	async toCloudflareAttachments(attachments) {
		const arrayBufferAttachments = await this.toArrayBufferAttachments(attachments);

		return arrayBufferAttachments.map(attachment => {
			const item = {
				content: attachment.content,
				filename: attachment.filename,
				type: attachment.mimeType || attachment.contentType || attachment.type || 'application/octet-stream',
				disposition: attachment.contentId ? 'inline' : 'attachment'
			};

			if (attachment.contentId) {
				item.contentId = attachment.contentId.replace(/^<|>$/g, '');
			}

			return item;
		});
	},

	async toArrayBufferAttachments(attachments = []) {
		const result = [];

		for (const attachment of attachments) {
			const content = await this.toAttachmentArrayBuffer(attachment);
			if (!content) {
				continue;
			}

			result.push({ ...attachment, content });
		}

		return result;
	},

	async toAttachmentArrayBuffer(attachment) {
		let content = attachment.content;

		if (!content) {
			return null;
		}

		if (content instanceof ArrayBuffer) {
			return content;
		}

		if (content instanceof Uint8Array) {
			return content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength);
		}

		if (typeof content === 'string') {
			if (content.startsWith('data:')) {
				content = content.split(',')[1] || content;
			}
			return fileUtils.base64ToUint8Array(content.replace(/\s+/g, '')).buffer;
		}

		return content;
	},

	//处理站内邮件发送
	async HandleOnSiteEmail(c, receiveEmail, sendEmailData, attList) {

		const { noRecipient  } = await settingService.query(c);

		//查询所有收件人账号信息
		let accountList = await orm(c).select().from(account).where(inArray(account.email, receiveEmail)).all();

		//查询所有收件人权限身份
		const userIds = accountList.map(accountRow => accountRow.userId);
		let roleList = await roleService.selectByUserIds(c, userIds);

		//封装数据库准备保存到数据库
		const emailDataList = [];

		for (const email of receiveEmail) {

			//把发件人邮件改成收件
			const emailValues = {...sendEmailData}
			emailValues.status = emailConst.status.RECEIVE;
			emailValues.type = emailConst.type.RECEIVE;
			emailValues.toEmail = email;
			//密送不随邮件下发，避免收件人看到彼此
			emailValues.bcc = '[]';
			emailValues.toName = emailUtils.getName(email);
			emailValues.emailId = null;

			const accountRow = accountList.find(accountRow => accountRow.email === email);

			//如果收件人存在就把邮件信息改成收件人的
			if (accountRow) {

				//设置给收件人保存
				emailValues.userId = accountRow.userId;
				emailValues.accountId = accountRow.accountId;
				emailValues.type = emailConst.type.RECEIVE;
				emailValues.status = emailConst.status.RECEIVE;

				const roleRow = roleList.find(roleRow => roleRow.userId === accountRow.userId) || {};

				let { banEmail, availDomain } = roleRow;

				//如果收件人没有这个域名的使用权限和有邮件拦截，就把邮件改为拒收状态
				if (email !== c.env.admin) {

					if (!roleService.hasAvailDomainPerm(availDomain, email)) {
						emailValues.status = emailConst.status.BOUNCED;
						emailValues.message = `The recipient <${email}> is not authorized to use this domain.`;
					} else if(roleService.isBanEmail(banEmail, sendEmailData.sendEmail)) {
						emailValues.status = emailConst.status.BOUNCED;
						emailValues.message = `The recipient <${email}> is disabled from receiving emails.`;
					}

				}

				emailDataList.push(emailValues);

			} else {

				//设置无收件人邮件信息
				emailValues.userId = 0;
				emailValues.accountId = 0;
				emailValues.type = emailConst.type.RECEIVE;
				emailValues.status = emailConst.status.NOONE;

				//如果无人收件关闭改为拒收
				if (noRecipient === settingConst.noRecipient.CLOSE) {
					emailValues.status = emailConst.status.BOUNCED;
					emailValues.message = `Recipient not found: <${email}>`;
				}

				emailDataList.push(emailValues);

			}

		}

		//保存邮件
		const receiveEmailList = emailDataList.filter(emailRow => emailRow.status === emailConst.status.RECEIVE || emailRow.status === emailConst.status.NOONE);

		for (const emailData of receiveEmailList) {

			const emailRow = await orm(c).insert(email).values(emailData).returning().get();
			await threadService.addToThread(c, emailRow);

			//设置附件保存
			for (const attRow of attList) {
				const attValues = {...attRow};
				attValues.emailId = emailRow.emailId;
				attValues.accountId = emailRow.accountId;
				attValues.userId = emailRow.userId;
				attValues.attId = null;
				await orm(c).insert(att).values(attValues).run();
			}

			// 站内自发同样是一次收信，插完收件副本后补发 FCM。
			const push = fcmService.sendToUser({ env: c.env }, emailRow.userId, {
				emailId: emailRow.emailId,
				sender: sendEmailData.sendEmail,
				name: sendEmailData.name,
				subject: sendEmailData.subject,
				snippet: String(sendEmailData.text || '').slice(0, 200)
			});
			if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(push);
			else await push;

		}

		const bouncedEmail = emailDataList.find(emailRow => emailRow.status === emailConst.status.BOUNCED);


		let status = emailConst.status.DELIVERED;
		let message = ''
		//如果有拒收邮件，就把发件人的邮件改成拒收
		if (bouncedEmail) {
			const messageJson = { message: bouncedEmail.message };
			message = JSON.stringify(messageJson);
			status = emailConst.status.BOUNCED;
		}

		await orm(c).update(email).set({ status, message: message }).where(eq(email.emailId, sendEmailData.emailId)).run();

	},

	imgReplace(content, cidAttList, r2domain) {

		if (!content) {
			return ''
		}

		const { document } = parseHTML(content);

		const images = Array.from(document.querySelectorAll('img'));

		const useAtts = []

		for (const img of images) {

			const src = img.getAttribute('src');
			if (src && src.startsWith('cid:') && cidAttList) {

				const cid = src.replace(/^cid:/, '');
				const attCidIndex = cidAttList.findIndex(cidAtt => cidAtt.contentId.replace(/^<|>$/g, '') === cid);

				if (attCidIndex > -1) {
					const cidAtt = cidAttList[attCidIndex];
					img.setAttribute('src', '{{domain}}' + cidAtt.key);
					useAtts.push(cidAtt)
				}

			}

			r2domain = domainUtils.toOssDomain(r2domain)

			if (src && src.startsWith(r2domain + '/')) {
				img.setAttribute('src', src.replace(r2domain + '/', '{{domain}}'));
			}

		}

		useAtts.forEach(att => {
			att.type = attConst.type.EMBED
		})

		return document.toString();
	},

	// 硬删除后同步会话汇总：少量行逐条递减；批量删除按会话重算，避免逐封查汇总
	async syncThreadSummaryAfterDelete(c, rows) {
		if (!rows || rows.length === 0) return;
		if (rows.length <= 20) {
			for (const row of rows) {
				await threadService.removeFromThread(c, row);
			}
			return;
		}
		const threads = new Map();
		for (const row of rows) {
			if (!threadService.inInboxScope(row) || !row.threadKey) continue;
			threads.set(`${row.userId}:${row.threadKey}`, { userId: row.userId, threadKey: row.threadKey });
		}
		for (const thread of threads.values()) {
			await threadService.refreshThreadSummary(c, thread.userId, thread.threadKey);
		}
	},

	selectById(c, emailId, userId) {
		const conditions = [eq(email.emailId, emailId), eq(email.isDel, isDel.NORMAL)];
		// 传 userId 时限定本人：回复只能引用自己的邮件，避免跨账号读取
		if (userId !== undefined) conditions.push(eq(email.userId, userId));
		return orm(c).select().from(email).where(and(...conditions)).get();
	},

	async latest(c, params, userId) {
		let { emailId, accountId, allReceive } = params;
		allReceive = Number(allReceive);

		if (isNaN(allReceive)) {
			let accountRow = await accountService.selectById(c, accountId);
			allReceive = accountRow.allReceive;
		}

		let list = await orm(c).select({...email}).from(email)
			.leftJoin(
				account,
				eq(account.accountId, email.accountId)
			)
			.where(
				and(
					gt(email.emailId, emailId),
					eq(email.userId, userId),
					eq(email.isDel, isDel.NORMAL),
					eq(email.spam, 0),
					eq(account.isDel, isDel.NORMAL),
					allReceive ? eq(1,1) : eq(email.accountId, accountId),
					eq(email.type, emailConst.type.RECEIVE)
				))
			.orderBy(desc(email.emailId))
			.limit(20);

		await this.emailAddAtt(c, list);

		return list;
	},

	async physicsDelete(c, params) {
		let { emailIds } = params;
		emailIds = emailIds.split(',').map(Number);
		const ids = [...new Set(emailIds)];
		await attService.removeByEmailIds(c, ids);
		await starService.removeByEmailIds(c, ids);
		for (const chunk of chunks(ids)) {
			// 先取会话字段，硬删除后按收件箱口径递减汇总
			const rows = await orm(c).select({
				emailId: email.emailId,
				userId: email.userId,
				threadKey: email.threadKey,
				type: email.type,
				isDel: email.isDel,
				spam: email.spam,
				unread: email.unread
			}).from(email).where(inArray(email.emailId, chunk)).all();
			await orm(c).delete(email).where(inArray(email.emailId, chunk)).run();
			await this.syncThreadSummaryAfterDelete(c, rows);
		}
	},

	// 自动清理：删除早于 autoCleanDays 天的邮件，排除 autoCleanExclude 中的用户邮箱（移植自 cloud-mail v3.2.0）
	async autoClean(c) {
		const { autoCleanDays, autoCleanExclude } = await settingService.query(c);
		const days = Number(autoCleanDays);

		if (!days || days <= 0) {
			return;
		}

		const cutoff = dayjs().subtract(days, 'day').format('YYYY-MM-DD HH:mm:ss');
		const excludeEmails = String(autoCleanExclude || '')
			.split(/[,，]/)
			.map(item => item.trim())
			.filter(Boolean);

		let excludeUserIds = [];
		if (excludeEmails.length) {
			const rows = await orm(c)
				.select({ userId: user.userId })
				.from(user)
				.where(sql`lower(${user.email}) IN (${sql.join(excludeEmails.map(e => sql`${e.toLowerCase()}`), sql`, `)})`)
				.all();
			excludeUserIds = rows.map(row => row.userId);
		}

		const batchSize = 95;

		while (true) {
			// 只清理收到的邮件；星标是用户「要留着」的显式信号，已发邮件是发件凭证，都不能自动物理删除
			const conditions = [
				lt(email.createTime, cutoff),
				eq(email.type, emailConst.type.RECEIVE),
				sql`NOT EXISTS (SELECT 1 FROM star s WHERE s.email_id = email.email_id)`
			];
			if (excludeUserIds.length) {
				conditions.push(notInArray(email.userId, excludeUserIds));
			}

			const rows = await orm(c)
				.select({ emailId: email.emailId })
				.from(email)
				.where(and(...conditions))
				.limit(batchSize)
				.all();

			if (!rows.length) {
				break;
			}

			const emailIds = rows.map(row => row.emailId);
			await this.physicsDelete(c, { emailIds: emailIds.join(',') });

			if (rows.length < batchSize) {
				break;
			}
		}
	},

	async physicsDeleteUserIds(c, userIds) {
		await attService.removeByUserIds(c, userIds);
		await orm(c).delete(email).where(inArray(email.userId, userIds)).run();
		for (const chunk of chunks([...new Set(userIds)])) {
			await c.env.db.prepare(`DELETE FROM thread_summary WHERE user_id IN (${chunk.map(() => '?').join(',')})`)
				.bind(...chunk).run();
		}
	},

	async retry(c, emailId, userId) {
		const emailRow = await orm(c).select().from(email).where(and(
			eq(email.emailId, Number(emailId)),
			eq(email.userId, userId),
			eq(email.type, emailConst.type.SEND)
		)).get();
		if (!emailRow) throw new BizError(t('emailNotExist'), 404);
		if (![emailConst.status.BOUNCED, emailConst.status.FAILED, emailConst.status.DELAYED].includes(emailRow.status)) {
			throw new BizError(t('retryNotAllowed'), 400);
		}
		const attachments = [];
		for (const item of await attService.selectByEmailIds(c, [emailRow.emailId])) {
			const obj = await r2Service.getObj(c, item.key);
			if (!obj) continue;
			const bytes = new Uint8Array(await obj.arrayBuffer());
			let binary = '';
			for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
			attachments.push({...item, contentType: item.mimeType, content: btoa(binary)});
		}
		const addressList = (value) => {
			try { return JSON.parse(value || '[]').map(item => item.address || item).filter(Boolean); } catch { return []; }
		};
		const receiveEmail = addressList(emailRow.recipient);
		return this.send(c, {
			accountId: emailRow.accountId,
			name: emailRow.name,
			sendType: 'send',
			emailId: null,
			receiveEmail: receiveEmail.length ? receiveEmail : [emailRow.toEmail].filter(Boolean),
			text: emailRow.text,
			content: emailRow.content,
			subject: emailRow.subject,
			attachments,
			cc: addressList(emailRow.cc),
			bcc: addressList(emailRow.bcc)
		}, userId);
	},

	updateEmailStatus(c, params) {
		const { status, resendEmailId, message, excludeStatuses } = params;
		const conditions = [eq(email.resendEmailId, resendEmailId)];
		// Webhook 事件可能乱序到达：非终态事件不允许覆盖已投递/退信/投诉/失败的邮件
		if (Array.isArray(excludeStatuses) && excludeStatuses.length) {
			conditions.push(notInArray(email.status, excludeStatuses));
		}
		return orm(c).update(email).set({
			status: status,
			message: message
		}).where(and(...conditions)).returning().get();
	},

	async selectUserEmailCountList(c, userIds, type, del = isDel.NORMAL) {
		const result = await orm(c)
			.select({
				userId: email.userId,
				count: count(email.emailId)
			})
			.from(email)
			.where(and(
				inArray(email.userId, userIds),
				eq(email.type, type),
				eq(email.isDel, del),
				ne(email.status, emailConst.status.SAVING),
			))
			.groupBy(email.userId);
		return result;
	},

	async allList(c, params) {

		let { emailId, size, name, subject, accountEmail, userEmail, type, timeSort, keyword, page, category } = params;

		size = Number(size);

		emailId = Number(emailId);
		timeSort = Number(timeSort);
		page = Number(page) || 0;

		if (size > 50) {
			size = 50;
		}

		if (!emailId) {

			if (timeSort) {
				emailId = 0;
			} else {
				emailId = 9999999999;
			}

		}

		const conditions = [];

		if (type === 'send') {
			conditions.push(eq(email.type, emailConst.type.SEND));
		}

		if (type === 'receive') {
			conditions.push(eq(email.type, emailConst.type.RECEIVE));
		}

		if (type === 'delete') {
			conditions.push(eq(email.isDel, isDel.DELETE));
		}

		if (type === 'noone') {
			conditions.push(eq(email.status, emailConst.status.NOONE));
		}

		if (category && category !== 'all') {
			conditions.push(eq(email.category, category));
		}

		if (userEmail) {
			conditions.push(sql`${user.email} COLLATE NOCASE LIKE ${'%'+ userEmail + '%'}`);
		}

		if (accountEmail) {
			conditions.push(
				or(
					sql`${email.toEmail} COLLATE NOCASE LIKE ${'%'+ accountEmail + '%'}`,
					sql`${email.sendEmail} COLLATE NOCASE LIKE ${'%'+ accountEmail + '%'}`,
				)
			)
		}

		if (name) {
			conditions.push(sql`${email.name} COLLATE NOCASE LIKE ${'%'+ name + '%'}`);
		}

		if (subject) {
			conditions.push(sql`${email.subject} COLLATE NOCASE LIKE ${'%'+ subject + '%'}`);
		}

		if (keyword) {
			const like = '%' + keyword + '%';
			conditions.push(or(
				sql`${email.name} COLLATE NOCASE LIKE ${like}`,
				sql`${email.subject} COLLATE NOCASE LIKE ${like}`,
				sql`${email.sendEmail} COLLATE NOCASE LIKE ${like}`,
				sql`${email.toEmail} COLLATE NOCASE LIKE ${like}`,
				sql`${email.text} COLLATE NOCASE LIKE ${like}`,
			));
		}

		conditions.push(ne(email.status, emailConst.status.SAVING));

		const countConditions = [...conditions];

		if (page <= 0) {
			if (timeSort) {
				conditions.unshift(gt(email.emailId, emailId));
			} else {
				conditions.unshift(lt(email.emailId, emailId));
			}
		}

		const query = orm(c).select({ ...email, userEmail: user.email })
			.from(email)
			.leftJoin(user, eq(email.userId, user.userId))
			.where(and(...conditions));

		const queryCount = orm(c).select({ total: count() })
			.from(email)
			.leftJoin(user, eq(email.userId, user.userId))
			.where(and(...countConditions));

		if (timeSort) {
			query.orderBy(asc(email.emailId));
		} else {
			query.orderBy(desc(email.emailId));
		}

		const listQuery = page > 0 ? query.limit(size).offset((page - 1) * size).all() : query.limit(size).all();
		const totalQuery = queryCount.get();
		const latestEmailQuery = orm(c).select().from(email)
			.where(and(
				eq(email.type, emailConst.type.RECEIVE),
				ne(email.status, emailConst.status.SAVING)
			))
			.orderBy(desc(email.emailId)).limit(1).get();

		let [list, totalRow, latestEmail] = await Promise.all([listQuery, totalQuery, latestEmailQuery]);

		await this.emailAddAtt(c, list);
		// 全部邮件页同样需要签名远程图片/样式；按收件人签名，不按当前管理员。
		for (const row of list) {
			if (row.content) row.content = await attService.signContent(c, row.content, row.userId);
		}

		if (!latestEmail) {
			latestEmail = {
				emailId: 0,
				accountId: 0,
				userId: 0,
			}
		}

		return { list: list, total: totalRow.total, latestEmail };
	},

	async allEmailLatest(c, params) {

		const { emailId } = params;

		let list = await orm(c).select({...email, userEmail: user.email}).from(email)
			.leftJoin(user, eq(email.userId, user.userId))
			.where(
				and(
					gt(email.emailId, emailId),
					eq(email.type, emailConst.type.RECEIVE),
					ne(email.status, emailConst.status.SAVING)
				))
			.orderBy(desc(email.emailId))
			.limit(20);

		await this.emailAddAtt(c, list);
		for (const row of list) {
			if (row.content) row.content = await attService.signContent(c, row.content, row.userId);
		}

		return list;
	},

	async emailAddAtt(c, list) {

		const emailIds = list.map(item => item.emailId);

		if (emailIds.length > 0) {

			const attList = await attService.selectByEmailIds(c, emailIds);

			// 签名是纯 CPU 的 HMAC，逐条 await 会把列表接口延迟拉成「附件数 × 单次签名」；
			// 这里并行签名，每封邮件的 attList 归属保持不变。
			await Promise.all(list.map(async emailRow => {
				const atts = attList.filter(attRow => attRow.emailId === emailRow.emailId);
				await Promise.all(atts.map(async attRow => {
					attRow.url = await attService.signKey(c, attRow.key, emailRow.userId);
				}));
				emailRow.attList = atts;
			}));
		}
	},

	async restoreByUserId(c, userId) {
		const rows = await c.env.db.prepare(`
			SELECT DISTINCT thread_key AS threadKey FROM email
			WHERE user_id = ? AND is_del = ? AND type = 0 AND spam = 0 AND thread_key <> ''
		`).bind(userId, isDel.DELETE).all();
		await orm(c).update(email).set({ isDel: isDel.NORMAL }).where(eq(email.userId, userId)).run();
		for (const row of rows.results || []) {
			await threadService.refreshThreadSummary(c, userId, row.threadKey);
		}
	},

	async completeReceive(c, status, emailId) {
		const row = await orm(c).update(email).set({
			isDel: isDel.NORMAL,
			status: status
		}).where(eq(email.emailId, emailId)).returning().get();
		// 收信完成后入会话汇总（被拦截/垃圾邮件不会进入收件箱口径）
		await threadService.addToThread(c, row);
		return row;
	},

	async completeReceiveAll(c) {
		await c.env.db.prepare(`UPDATE email as e SET status = ${emailConst.status.RECEIVE} WHERE status = ${emailConst.status.SAVING} AND EXISTS (SELECT 1 FROM account WHERE account_id = e.account_id)`).run();
		await c.env.db.prepare(`UPDATE email as e SET status = ${emailConst.status.NOONE} WHERE status = ${emailConst.status.SAVING} AND NOT EXISTS (SELECT 1 FROM account WHERE account_id = e.account_id)`).run();
	},

	async batchDelete(c, params) {
		let { sendName, sendEmail, toEmail, subject, startTime, endTime, type  } = params

		let right = type === 'left' || type === 'include'
		let left = type === 'include'

		const conditions = []

		if (sendName) {
			conditions.push(like(email.name,`${left ? '%' : ''}${sendName}${right ? '%' : ''}`))
		}

		if (subject) {
			conditions.push(like(email.subject,`${left ? '%' : ''}${subject}${right ? '%' : ''}`))
		}

		if (sendEmail) {
			conditions.push(like(email.sendEmail,`${left ? '%' : ''}${sendEmail}${right ? '%' : ''}`))
		}

		if (toEmail) {
			conditions.push(like(email.toEmail,`${left ? '%' : ''}${toEmail}${right ? '%' : ''}`))
		}

		if (startTime && endTime) {
			conditions.push(gte(email.createTime,`${startTime}`))
			conditions.push(lte(email.createTime,`${endTime}`))
		}

		if (conditions.length === 0) {
			return;
		}

		const emailRows = await orm(c).select({
			emailId: email.emailId,
			userId: email.userId,
			threadKey: email.threadKey,
			type: email.type,
			isDel: email.isDel,
			spam: email.spam,
			unread: email.unread
		}).from(email).where(conditions.length > 1 ? and(...conditions) : conditions[0]).all();

		if (emailRows.length === 0){
			return;
		}

		const emailIds = emailRows.map(row => row.emailId);

		await attService.removeByEmailIds(c, emailIds);

		await orm(c).delete(email).where(conditions.length > 1 ? and(...conditions) : conditions[0]).run();
		await this.syncThreadSummaryAfterDelete(c, emailRows);
	},

	async physicsDeleteByAccountId(c, accountId) {
		const rows = await orm(c).select({
			emailId: email.emailId,
			userId: email.userId,
			threadKey: email.threadKey,
			type: email.type,
			isDel: email.isDel,
			spam: email.spam,
			unread: email.unread
		}).from(email).where(eq(email.accountId, accountId)).all();
		await attService.removeByAccountId(c, accountId);
		await orm(c).delete(email).where(eq(email.accountId, accountId)).run();
		await this.syncThreadSummaryAfterDelete(c, rows);
	},

	async read(c, params, userId) {
			const emailIds = normalizeEmailIds(params?.emailIds);
			// 空列表本来也没什么可标的
			if (emailIds.length === 0) return;
			const deltas = new Map();
			for (const chunk of chunks([...new Set(emailIds)])) {
				const rows = await orm(c).select({
					emailId: email.emailId,
					userId: email.userId,
					threadKey: email.threadKey,
					type: email.type,
					isDel: email.isDel,
					spam: email.spam,
					unread: email.unread
				}).from(email)
					.where(and(eq(email.userId, userId), inArray(email.emailId, chunk)))
					.all();
				await orm(c).update(email).set({ unread: emailConst.unread.READ }).where(and(eq(email.userId, userId), inArray(email.emailId, chunk))).run();
				for (const row of rows) {
					if (!threadService.inInboxScope(row) || Number(row.unread) !== emailConst.unread.UNREAD) continue;
					deltas.set(row.threadKey, (deltas.get(row.threadKey) || 0) - 1);
				}
			}
			for (const [threadKey, delta] of deltas) {
				await threadService.changeUnreadCount(c, userId, threadKey, delta);
			}
		},

	async unread(c, params, userId) {
			const emailIds = normalizeEmailIds(params?.emailIds);
			if (emailIds.length === 0) return;
			const deltas = new Map();
			for (const chunk of chunks([...new Set(emailIds)])) {
				const rows = await orm(c).select({
					emailId: email.emailId,
					userId: email.userId,
					threadKey: email.threadKey,
					type: email.type,
					isDel: email.isDel,
					spam: email.spam,
					unread: email.unread
				}).from(email)
					.where(and(eq(email.userId, userId), inArray(email.emailId, chunk)))
					.all();
				await orm(c).update(email).set({ unread: emailConst.unread.UNREAD }).where(and(eq(email.userId, userId), inArray(email.emailId, chunk))).run();
				for (const row of rows) {
					if (!threadService.inInboxScope(row) || Number(row.unread) !== emailConst.unread.READ) continue;
					deltas.set(row.threadKey, (deltas.get(row.threadKey) || 0) + 1);
				}
			}
			for (const [threadKey, delta] of deltas) {
				await threadService.changeUnreadCount(c, userId, threadKey, delta);
			}
		},

	async moveCategory(c, params, userId) {
			const { emailIds, category } = params;
			const allowed = ['primary', 'social', 'promotion', 'updates', 'important', 'ads', 'spam'];
			if (!allowed.includes(category)) throw new BizError('无效的邮件分类');
			if (!Array.isArray(emailIds) || emailIds.length === 0) return;
			const ids = [...new Set(emailIds.map(Number).filter(Number.isInteger))];
			if (ids.length === 0) return;
			for (const chunk of chunks(ids)) {
				const rows = await orm(c).select({
					emailId: email.emailId,
					userId: email.userId,
					threadKey: email.threadKey,
					type: email.type,
					isDel: email.isDel,
					spam: email.spam,
					unread: email.unread,
					subject: email.subject,
					name: email.name,
					sendEmail: email.sendEmail,
					status: email.status,
					createTime: email.createTime
				}).from(email)
					.where(and(eq(email.userId, userId), inArray(email.emailId, chunk)))
					.all();
				for (const row of rows) {
					const wasSpam = Number(row.spam) === 1;
					const willSpam = category === 'spam';
					// 以「旧 spam 值」作为条件逐行更新：双击或并发提交时，后到的请求拿不到旧状态，
					// 就不会再对 thread_summary 做一次加减，避免会话计数漂移。
					const moved = await orm(c).update(email).set({ category, spam: willSpam ? 1 : 0 })
						.where(and(
							eq(email.userId, userId),
							eq(email.emailId, row.emailId),
							eq(email.spam, row.spam)
						)).run();
					const changed = Number(moved?.meta?.changes ?? moved?.changes ?? 0) > 0;
					if (!changed) continue;
					if (!wasSpam && willSpam) {
						await threadService.removeFromThread(c, row);
					} else if (wasSpam && !willSpam) {
						await threadService.addToThread(c, { ...row, spam: 0, category });
					} else if (!willSpam) {
						await threadService.updateLatestCategory(c, userId, row.threadKey, row.emailId, category);
					}
				}
			}
			await this.bumpTotalCache(c, userId);
		},

	// 列表 total 走计数表的映射：只有 where 条件能被单个总数列精确表达时才返回列名，
	// 其余（搜索 / 日期范围 / 状态 / 具体分类 / 全部分类）返回 null，继续走 count(*)。
	totalCounterColumn({ text, startDate, endDate, status, category, mailbox, type }) {
		if (String(text || '').trim()) return null;
		if (startDate || endDate) return null;
		if (status != null && status !== '') return null;
		if (category && category !== 'all' && category !== 'spam') return null;
		if (mailbox === 'all') return null;
		if (mailbox === 'deleted') return 'deleted_total';
		if (mailbox === 'spam' || category === 'spam') return Number(type) === 0 ? 'spam_total' : null;
		// inbox 旧列即未读收件数，正好是「未读」视图的口径
		if (mailbox === 'unread') return Number(type) === 0 ? 'inbox' : null;
		if (Number(type) === 1) return 'sent_total';
		if (Number(type) === 0) return 'inbox_total';
		return null;
	},

	// 计数由 email 表触发器增量维护，读路径只取一行，不再扫描整表。
	async totalCacheVersion(c, userId) {
		return (await c.env.kv?.get(`email:total:v:${userId}`)) || '0';
	},

	// 只在新邮件/删除/移动/垃圾标记时递增版本；读、星标不改变总数，不失效。
	async bumpTotalCache(c, userId) {
		if (!c.env.kv || !userId) return;
		await c.env.kv.put(`email:total:v:${userId}`, String(Date.now()), { expirationTtl: 7 * 24 * 60 * 60 });
	},

	async counts(c, userId, accountId = null, allReceive = false) {
		const scoped = Boolean(accountId && !allReceive);
		const row = await c.env.db.prepare(`
			SELECT
				COALESCE(SUM(inbox), 0) AS inbox,
				COALESCE(SUM(sent), 0) AS sent,
				COALESCE(SUM(deleted), 0) AS deleted,
				COALESCE(SUM(spam), 0) AS spam,
				COALESCE(SUM(primary_c), 0) AS primary_c,
				COALESCE(SUM(social), 0) AS social,
				COALESCE(SUM(promotion), 0) AS promotion,
				COALESCE(SUM(updates), 0) AS updates,
				COALESCE(SUM(important), 0) AS important,
				COALESCE(SUM(ads), 0) AS ads
			FROM email_count WHERE user_id = ?${scoped ? ' AND account_id = ?' : ''}
		`).bind(...(scoped ? [userId, accountId] : [userId])).first();
		const n = key => Number(row?.[key]) || 0;
		const scopeSql = scoped ? ' AND account_id = ?' : '';
		const scopeBind = scoped ? [userId, accountId] : [userId];
		// 四个总数由 email 表触发器维护在 email_count 里，这里只取一行，不再 SUM 整张 email。
		// 口径与旧实现（SUM(CASE ...) FROM email WHERE user_id）完全一致，都不看 account.is_del。
		const totals = await c.env.db.prepare(`
			SELECT
				COALESCE(SUM(inbox_total),0) AS inbox_total,
				COALESCE(SUM(sent_total),0) AS sent_total,
				COALESCE(SUM(deleted_total),0) AS deleted_total,
				COALESCE(SUM(spam_total),0) AS spam_total
			FROM email_count WHERE user_id = ?${scopeSql}
		`).bind(...scopeBind).first();
		const t = key => Number(totals?.[key]) || 0;
		const starJoin = scoped ? ' JOIN email e ON e.email_id = s.email_id AND e.account_id = ?' : '';
		const star = await c.env.db.prepare(`
			SELECT COUNT(*) AS total FROM star s${starJoin} WHERE s.user_id = ?
		`).bind(...(scoped ? [accountId, userId] : [userId])).first();
		return {
			menu: {
				inbox: t('inbox_total'),
				unread: n('inbox'),
				sent: t('sent_total'),
				deleted: t('deleted_total'),
				spam: t('spam_total'),
				starred: Number(star?.total) || 0
			},
			category: { primary: n('primary_c'), social: n('social'), promotion: n('promotion'), updates: n('updates'), important: n('important'), ads: n('ads'), spam: n('spam') }
		};
	},

	// 仅修复口径时使用；日常读路径不调用。
	async repairCounts(c, userId = null) {
		const where = userId ? 'WHERE user_id = ?' : '';
		const bind = userId ? [userId] : [];
		await c.env.db.prepare(`DELETE FROM email_count ${where}`).bind(...bind).run();
		await c.env.db.prepare(`
			INSERT INTO email_count
			(user_id, account_id, inbox, sent, deleted, spam, primary_c, social, promotion, updates, important, ads, inbox_total, sent_total, deleted_total, spam_total)
			SELECT user_id, account_id,
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND unread=0 THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND spam=0 AND type=1 THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=1 THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=1 AND unread=0 THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=0 AND unread=0 AND category='primary' THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=0 AND unread=0 AND category='social' THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=0 AND unread=0 AND category='promotion' THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=0 AND unread=0 AND category='updates' THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=0 AND unread=0 AND category='important' THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=0 AND unread=0 AND category='ads' THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=0 THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND spam=0 AND type=1 THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=1 THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=1 THEN 1 ELSE 0 END),0)
			FROM email ${where} GROUP BY user_id, account_id
		`).bind(...bind).run();
	},

	async categoryCounts(c, userId) {
		return (await this.counts(c, userId)).category;
	},

	async menuCounts(c, userId) {
		return (await this.counts(c, userId)).menu;
	},

		async spam(c, params, userId) {
			const row = await orm(c).select({
				emailId: email.emailId,
				userId: email.userId,
				threadKey: email.threadKey,
				type: email.type,
				isDel: email.isDel,
				spam: email.spam,
				unread: email.unread
			}).from(email).where(and(eq(email.userId, userId), eq(email.emailId, Number(params.emailId)))).get();
			await this.updateOwn(c, params.emailId, userId, { spam: 1 });
			if (row) await threadService.removeFromThread(c, row);
			await this.bumpTotalCache(c, userId);
		},

		async spamCancel(c, params, userId) {
			// 只有真正从垃圾邮件切回收件箱的那一次才加回会话汇总，重复提交不会重复计数
			const row = await orm(c).update(email).set({ spam: 0 })
				.where(and(
					eq(email.userId, userId),
					eq(email.emailId, Number(params.emailId)),
					eq(email.spam, 1)
				))
				.returning().get();
			if (row) await threadService.addToThread(c, row);
			await this.bumpTotalCache(c, userId);
		},

		async restore(c, params, userId) {
			// 仅当邮件确实处于删除状态时才恢复并加回会话汇总，避免重复点击导致计数翻倍
			const row = await orm(c).update(email).set({ isDel: isDel.NORMAL })
				.where(and(
					eq(email.userId, userId),
					eq(email.emailId, Number(params.emailId)),
					eq(email.isDel, isDel.DELETE)
				))
				.returning().get();
			if (row) await threadService.addToThread(c, row);
			await this.bumpTotalCache(c, userId);
		},

		// 回收站里彻底删除：只删自己的邮件（/email/delete 在 syncDelete 关闭时只是重复打删除标记）
		async physicsDeleteOwn(c, params, userId) {
			const row = await orm(c).select({ emailId: email.emailId }).from(email)
				.where(and(eq(email.userId, userId), eq(email.emailId, Number(params.emailId)))).get();
			if (row) {
				await this.physicsDelete(c, { emailIds: String(row.emailId) });
				await this.bumpTotalCache(c, userId);
			}
		},

		async clearDeleted(c, userId) {
			let total = 0;
			while (true) {
				const rows = await orm(c).select({ emailId: email.emailId }).from(email)
					.where(and(eq(email.userId, userId), eq(email.isDel, isDel.DELETE)))
					.limit(95).all();
				if (!rows.length) break;
				await this.physicsDelete(c, { emailIds: rows.map(row => row.emailId).join(',') });
				total += rows.length;
				if (rows.length < 95) break;
			}
			await this.bumpTotalCache(c, userId);
			return total;
		},

		// 只改当前用户自己的邮件，避免越权改他人分类
		async updateOwn(c, emailId, userId, values) {
			await orm(c).update(email).set(values).where(and(eq(email.userId, userId), eq(email.emailId, Number(emailId)))).run();
		},

		// v1.0: GET /email/detail?emailId= —— 单封详情，复用 emailAddAtt 组装 attList（T-02 根治）
		async detail(c, params, userId) {
			const emailId = Number(params.emailId);
			const row = await orm(c).select({
				...email,
				starId: star.starId
			})
				.from(email)
				.leftJoin(star, and(eq(star.emailId, email.emailId), eq(star.userId, userId)))
				.where(and(
					eq(email.emailId, emailId),
					eq(email.userId, userId)
				))
				.get();

			if (!row) {
				// 已删除邮件也允许本人阅读，不能把“不存在”误报成认证失效。
				throw new BizError(t('emailNotExist'));
			}

			const detail = { ...row, isStar: row.starId != null ? 1 : 0 };
			await this.emailAddAtt(c, [detail]);
			detail.content = await attService.signContent(c, detail.content, userId);
			return detail;
		},

		// 退订管理：按发件人聚合带 List-Unsubscribe 的邮件，只返回当前用户的数据。
		async unsubscribeList(c, userId) {
			const { results } = await c.env.db.prepare(`
				SELECT send_email AS sendEmail, name,
					MAX(email_id) AS emailId, MAX(create_time) AS createTime,
					COUNT(*) AS count, MAX(list_unsubscribe) AS listUnsubscribe,
					MAX(list_unsubscribe_post) AS listUnsubscribePost
				FROM email
				WHERE user_id = ? AND is_del = 0 AND list_unsubscribe <> ''
				GROUP BY send_email
				ORDER BY createTime DESC
				LIMIT 200
			`).bind(userId).all();
			return results || [];
		},

		// 定时发送：附件是 base64，放在 KV 里，cron 到点再复用 send() 发信。
		async schedule(c, params, userId) {
			if (!c.env.kv) throw new BizError(t('operationFailed'));
			const at = new Date(params.scheduledAt);
			const now = Date.now();
			if (!Number.isFinite(at.getTime()) || at.getTime() < now + 30 * 1000) {
				throw new BizError(t('scheduleTimeInvalid'));
			}
			if (at.getTime() > now + 30 * 24 * 60 * 60 * 1000) {
				throw new BizError(t('scheduleTooFar'));
			}
			const id = crypto.randomUUID();
			const key = `scheduled:${userId}:${id}`;
			const payload = {...params, userId, scheduledAt: at.toISOString()};
			await c.env.kv.put(key, JSON.stringify(payload), {
				expirationTtl: Math.ceil((at.getTime() - now) / 1000) + 7 * 24 * 60 * 60
			});
			return {id, scheduledAt: payload.scheduledAt};
		},

		// 获取当前用户的排队定时邮件列表
		async listScheduled(c, userId) {
			if (!c.env.kv) return [];
			const prefix = `scheduled:${userId}:`;
			const list = [];
			let cursor;
			do {
				const page = await c.env.kv.list({ prefix, limit: 100, cursor });
				for (const item of page.keys) {
					if (item.name.endsWith(':sending')) continue;
					const raw = await c.env.kv.get(item.name);
					if (!raw) continue;
					try {
						const payload = JSON.parse(raw);
						const id = item.name.slice(prefix.length);
						list.push({
							id,
							accountEmail: payload.accountEmail,
							receiveEmail: payload.receiveEmail,
							subject: payload.subject,
							scheduledAt: payload.scheduledAt,
							attachmentsCount: Array.isArray(payload.attachments) ? payload.attachments.length : 0
						});
					} catch {}
				}
				cursor = page.list_complete ? undefined : page.cursor;
			} while (cursor);
			return list.sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));
		},

		// 取消某条待发送的定时邮件
		async cancelScheduled(c, id, userId) {
			if (!c.env.kv) throw new BizError(t('operationFailed'));
			const key = `scheduled:${userId}:${id}`;
			const raw = await c.env.kv.get(key);
			if (!raw) throw new BizError('该定时邮件不存在或已发送', 404);
			await c.env.kv.delete(key);
			return true;
		},

		// 定时发信抢占：D1 单条 UPSERT 原子抢占，同一 key 只有租约过期后才能再次抢到。
		// task_lease 迁移未执行时退回 KV 读改写（弱保护），至少不会因为迁移缺失而停止发送。
		async claimScheduled(c, key) {
			const seconds = 300;
			if (c.env.db) {
				try {
					const now = new Date();
					const until = new Date(now.getTime() + seconds * 1000).toISOString();
					const res = await c.env.db.prepare(`
						INSERT INTO task_lease (lease_key, lease_until) VALUES (?, ?)
						ON CONFLICT(lease_key) DO UPDATE SET lease_until = excluded.lease_until
						WHERE task_lease.lease_until < ?
					`).bind(key, until, now.toISOString()).run();
					return Number(res?.meta?.changes ?? res?.changes ?? 0) > 0;
				} catch (e) {
					console.warn('scheduled claim lease unavailable, fallback to KV', { message: e?.message });
				}
			}
			const claimKey = key + ':sending';
			if (await c.env.kv.get(claimKey)) return false;
			await c.env.kv.put(claimKey, '1', { expirationTtl: seconds });
			return true;
		},

		async releaseScheduledClaim(c, key) {
			if (c.env.db) {
				try {
					await c.env.db.prepare('DELETE FROM task_lease WHERE lease_key = ?').bind(key).run();
				} catch (e) {
					// 忽略：租约到期后自动失效
				}
			}
			await c.env.kv.delete(key + ':sending').catch(() => {});
		},

		async sendScheduled(c) {
			if (!c.env.kv) return;
			let cursor;
			do {
				// KV list 单次最多 1000 条，必须翻页，否则第 1000 条之后的定时信永远发不出去。
				const page = await c.env.kv.list({ prefix: 'scheduled:', limit: 1000, cursor });
				for (const item of page.keys) {
					const raw = await c.env.kv.get(item.name);
					if (!raw) continue;
					let payload;
					try {
						payload = JSON.parse(raw);
					} catch {
						await c.env.kv.delete(item.name);
						continue;
					}
					if (!payload.scheduledAt || new Date(payload.scheduledAt).getTime() > Date.now()) continue;
					// 先原子抢占再发：cron 可能并发（多实例/重叠触发），KV 的读后写不是原子的，
					// 用 D1 task_lease 单条 UPSERT 抢占；迁移未执行时退回 KV 弱保护。
					if (!await this.claimScheduled(c, item.name)) continue;
					try {
						await this.send(c, payload, payload.userId);
						await c.env.kv.delete(item.name);
					} catch (error) {
						console.error('scheduled send failed', item.name, error);
						// 失败保留，下一次 cron 重试；避免网络抖动直接丢信。
					} finally {
						await this.releaseScheduledClaim(c, item.name);
					}
				}
				cursor = page.list_complete ? undefined : page.cursor;
			} while (cursor);
		},

		// 用户手动分类即训练一个按发件人的规则；只影响该用户后续收信。
		async learn(c, emailId, userId, category, keyword = '') {
			const row = await orm(c).select({ sendEmail: email.sendEmail, subject: email.subject })
				.from(email)
				.where(and(eq(email.emailId, Number(emailId)), eq(email.userId, userId), eq(email.isDel, isDel.NORMAL)))
				.get();
			if (!row) throw new BizError(t('emailNotExist'));
			return mailRuleService.learn(c, userId, row.sendEmail, category, keyword || '');
		}
	};

export default emailService;
