/**
 * 站内 agent / MCP 共用的工具注册表
 *
 * 这里只有一份工具实现：
 *   - /mcp 端点把每个工具注册给外部 MCP 客户端
 *   - 站内 agent runner 直接调用同一批 handler
 * 不再维护两套"查邮件/发信/删信"逻辑。
 *
 * 每个工具声明 risk：
 *   read       只读，可直接执行
 *   write_low  可逆且无外发（标记已读），可直接执行
 *   write      外发或破坏性动作，必须先进入待确认队列
 */
import { z } from 'zod';
import emailService from '../service/email-service.js';
import accountService from '../service/account-service.js';
import permService from '../service/perm-service.js';
import userService from '../service/user-service.js';
import shareService from '../service/share-service.js';
import r2Service from '../service/r2-service.js';
import { emailConst } from '../const/entity-const.js';
import KvConst from '../const/kv-const.js';
import { t } from '../i18n/i18n.js';
import * as agentStore from '../agent/store.js';

const MCP_DELETE_DAILY_LIMIT = 200;
const AUDIT_LOG_LIMIT = 100;
const TEXT_EXT = ['txt', 'csv', 'json', 'md', 'log', 'xml', 'yaml', 'yml', 'ics', 'vcf'];
const MAX_ATTACHMENT_TEXT = 20000;
const MAX_ATTACHMENT_BASE64 = 1024 * 1024 * 1.5;

export const TOOL_RISK = {
	READ: 'read',
	WRITE_LOW: 'write_low',
	WRITE: 'write'
};

// 工具名 → 风险级别；未登记的默认按 write 处理（保守）
const TOOL_RISKS = {
	list_emails: TOOL_RISK.READ,
	read_email: TOOL_RISK.READ,
	find_attachments: TOOL_RISK.READ,
	read_attachment: TOOL_RISK.READ,
	search_contacts: TOOL_RISK.READ,
	mark_read: TOOL_RISK.WRITE_LOW,
	send_email: TOOL_RISK.WRITE,
	reply_email: TOOL_RISK.WRITE,
	delete_email: TOOL_RISK.WRITE,
	delete_attachment: TOOL_RISK.WRITE,
	share_file: TOOL_RISK.WRITE,
	save_memory: TOOL_RISK.WRITE
};

// 远程 MCP 工具无法判断副作用，一律按 write 处理
export function toolRisk(name) {
	return TOOL_RISKS[String(name || '')] || TOOL_RISK.WRITE;
}

export function isKnownTool(name) {
	return Object.prototype.hasOwnProperty.call(TOOL_RISKS, String(name || ''));
}

function isTextLike(mime, filename) {
	const type = String(mime || '').toLowerCase();
	if (type.startsWith('text/')) return true;
	if (['application/json', 'application/xml', 'application/csv', 'application/x-ndjson'].includes(type)) return true;
	const ext = String(filename || '').split('.').pop().toLowerCase();
	return TEXT_EXT.includes(ext);
}

async function toArrayBuffer(obj) {
	if (!obj) return null;
	if (obj instanceof ArrayBuffer) return obj;
	if (obj instanceof Uint8Array) return obj.buffer.slice(obj.byteOffset, obj.byteOffset + obj.byteLength);
	if (typeof obj.arrayBuffer === 'function') return await obj.arrayBuffer();
	return null;
}

// 大附件一次 spread 进 String.fromCharCode 会爆栈，按 32KB 分块拼接
function toBase64Chunked(bytes) {
	const chunk = 0x8000;
	let binary = '';
	for (let i = 0; i < bytes.length; i += chunk) {
		binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
	}
	return btoa(binary);
}

/**
 * @param c Hono 上下文（或调度器构造的最小上下文，至少含 env）
 * @param userId 作用域用户
 * @param options.scope 'main_account'（MCP 仅主账号）| 'user'（站内 agent 全部账号）
 * @param options.auditVia 'mcp' | 'agent'
 */
export function createToolRegistry(c, userId, options = {}) {
	const scope = options.scope === 'main_account' ? 'main_account' : 'user';
	const auditVia = options.auditVia === 'mcp' ? 'mcp' : 'agent';

	async function mainAccountId() {
		const list = await accountService.list(c, { size: 30 }, userId);
		const rows = Array.isArray(list) ? list : [];
		if (rows.length === 0) return 0;
		rows.sort((a, b) => b.sort - a.sort || b.accountId - a.accountId);
		return rows[0].accountId;
	}

	async function requirePerm(permKey) {
		const userRow = await userService.selectById(c, userId);
		if (userRow && userRow.email === c.env.admin) return true;
		const permKeys = await permService.userPermKeys(c, userId);
		return Array.isArray(permKeys) && permKeys.includes(permKey);
	}

	async function assertOwnedEmail(emailId) {
		const row = await emailService.detail(c, { emailId: Number(emailId) }, userId);
		if (!row || Number(row.userId) !== Number(userId)) {
			throw new Error(t('emailNotExist'));
		}
		if (scope === 'main_account') {
			const accountId = await mainAccountId();
			if (!accountId || Number(row.accountId) !== Number(accountId)) {
				throw new Error(t('emailNotExist'));
			}
		}
		return row;
	}

	async function allowAction(kind) {
		try {
			const dayKey = new Date().toISOString().slice(0, 10);
			const kvKey = KvConst.MCP_ACTION + kind + ':' + userId + ':' + dayKey;
			const cur = Number(await c.env.kv.get(kvKey, { type: 'text' }) || 0);
			if (cur >= MCP_DELETE_DAILY_LIMIT) return false;
			await c.env.kv.put(kvKey, String(cur + 1), { expirationTtl: 86400 });
			return true;
		} catch (e) {
			// KV 故障不阻断操作，确认闸门与权限校验仍在
			return true;
		}
	}

	async function audit(action, detail) {
		try {
			const logKey = KvConst.MCP_LOG + userId;
			const raw = await c.env.kv.get(logKey, { type: 'json' });
			const logs = Array.isArray(raw?.logs) ? raw.logs : [];
			const userRow = await userService.selectById(c, userId);
			let accountId = 0;
			try {
				accountId = await mainAccountId();
			} catch (e) {
				accountId = 0;
			}
			logs.push({
				action,
				via: auditVia,
				accountId,
				email: userRow?.email || '',
				detail: String(detail || '').slice(0, 200),
				at: new Date().toISOString()
			});
			await c.env.kv.put(logKey, JSON.stringify({ logs: logs.slice(-AUDIT_LOG_LIMIT) }), { expirationTtl: 60 * 60 * 24 * 30 });
		} catch (e) {
			console.warn('agent tool audit failed:', e?.message);
		}
	}

	const tools = [];

	// ---------- 只读 ----------

	tools.push({
		name: 'list_emails',
		description: '列出邮件，支持分页和文件夹/关键词筛选',
		risk: TOOL_RISK.READ,
		untrustedOutput: true,
		zod: {
			page: z.number().optional().default(1).describe('页码，从1开始'),
			pageSize: z.number().optional().default(20).describe('每页数量，最多 50'),
			folder: z.enum(['inbox', 'sent', 'trash', 'draft']).optional().describe('文件夹'),
			keyword: z.string().optional().describe('关键词搜索（主题/发件人/地址）')
		},
		async handler({ page = 1, pageSize = 20, folder, keyword }) {
			const size = Math.min(50, Math.max(1, Number(pageSize) || 20));
			const accountId = await mainAccountId();
			const params = {
				size,
				page: Math.max(1, Number(page) || 1),
				emailId: 0,
				timeSort: 0,
				accountId,
				allReceive: 0,
				type: emailConst.type.RECEIVE,
				mailbox: 'inbox'
			};
			if (folder === 'sent') {
				params.type = emailConst.type.SEND;
				params.mailbox = 'all';
			} else if (folder === 'trash') {
				params.mailbox = 'deleted';
			} else if (folder === 'draft') {
				params.type = emailConst.type.SEND;
				params.mailbox = 'all';
				params.status = emailConst.status.SAVING;
			}
			if (keyword) {
				params.text = String(keyword);
				params.searchType = 'all';
			}
			const result = await emailService.list(c, params, userId);
			return { total: result?.total || 0, list: result?.list || [] };
		}
	});

	tools.push({
		name: 'read_email',
		description: '读取单封邮件的完整内容（正文、附件列表等）',
		risk: TOOL_RISK.READ,
		untrustedOutput: true,
		zod: { id: z.string().describe('邮件ID') },
		async handler({ id }) {
			return await assertOwnedEmail(id);
		}
	});

	tools.push({
		name: 'find_attachments',
		description: '查找附件（可按文件名关键词或邮件ID过滤），返回附件元数据与所属邮件',
		risk: TOOL_RISK.READ,
		untrustedOutput: true,
		zod: {
			keyword: z.string().optional().describe('附件文件名关键词'),
			emailId: z.number().optional().describe('只查某封邮件的附件'),
			page: z.number().optional().default(1),
			pageSize: z.number().optional().default(20).describe('每页数量，最多 50')
		},
		async handler({ keyword, emailId, page = 1, pageSize = 20 }) {
			const size = Math.min(50, Math.max(1, Number(pageSize) || 20));
			const offset = (Math.max(1, Number(page) || 1) - 1) * size;
			const where = ['a.user_id = ?', 'a.type = 0', "(a.content_id IS NULL OR a.content_id = '')", 'e.is_del = 0'];
			const params = [Number(userId)];
			if (emailId) {
				where.push('a.email_id = ?');
				params.push(Number(emailId));
			}
			if (keyword) {
				where.push('a.filename LIKE ?');
				params.push(`%${String(keyword)}%`);
			}
			const totalRow = await c.env.db.prepare(
				`SELECT COUNT(*) AS total FROM attachments a JOIN email e ON e.email_id = a.email_id WHERE ${where.join(' AND ')}`
			).bind(...params).first();
			const { results } = await c.env.db.prepare(`
				SELECT a.att_id AS attId, a.email_id AS emailId, a.filename, a.mime_type AS mimeType, a.size,
					e.subject, e.name AS fromName, e.send_email AS fromEmail, e.create_time AS emailTime
				FROM attachments a JOIN email e ON e.email_id = a.email_id
				WHERE ${where.join(' AND ')}
				ORDER BY a.att_id DESC LIMIT ? OFFSET ?
			`).bind(...params, size, offset).all();
			return { total: Number(totalRow?.total || 0), list: results || [] };
		}
	});

	tools.push({
		name: 'read_attachment',
		description: '读取附件内容：文本类直接返回文本，二进制返回 base64（有大小上限）',
		risk: TOOL_RISK.READ,
		untrustedOutput: true,
		zod: { attId: z.number().describe('附件ID') },
		async handler({ attId }) {
			const row = await c.env.db.prepare(
				'SELECT * FROM attachments WHERE att_id = ? AND user_id = ? LIMIT 1'
			).bind(Number(attId), Number(userId)).first();
			if (!row) throw new Error('附件不存在');
			const obj = await r2Service.getObj(c, row.key);
			const buffer = await toArrayBuffer(obj);
			if (!buffer) throw new Error('附件内容读取失败');
			const size = buffer.byteLength;
			if (isTextLike(row.mime_type, row.filename)) {
				const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
				const clipped = text.length > MAX_ATTACHMENT_TEXT ? text.slice(0, MAX_ATTACHMENT_TEXT) : text;
				return {
					attId: Number(row.att_id),
					filename: row.filename,
					mimeType: row.mime_type,
					size,
					encoding: 'text',
					truncated: text.length > MAX_ATTACHMENT_TEXT,
					text: clipped
				};
			}
			const slice = buffer.byteLength > MAX_ATTACHMENT_BASE64 ? buffer.slice(0, MAX_ATTACHMENT_BASE64) : buffer;
			return {
				attId: Number(row.att_id),
				filename: row.filename,
				mimeType: row.mime_type,
				size,
				encoding: 'base64',
				truncated: buffer.byteLength > MAX_ATTACHMENT_BASE64,
				base64: toBase64Chunked(new Uint8Array(slice))
			};
		}
	});

	tools.push({
		name: 'search_contacts',
		description: '按姓名或邮箱搜索联系人，用于确定发信对象',
		risk: TOOL_RISK.READ,
		untrustedOutput: false,
		zod: { keyword: z.string().describe('姓名或邮箱关键词') },
		async handler({ keyword }) {
			const like = `%${String(keyword || '').trim()}%`;
			const { results } = await c.env.db.prepare(`
				SELECT name, email, group_name AS groupName, remark FROM contact
				WHERE user_id = ? AND is_del = 0 AND (name LIKE ? OR email LIKE ?)
				ORDER BY name LIMIT 20
			`).bind(Number(userId), like, like).all();
			return { list: results || [] };
		}
	});

	// ---------- 低风险写 ----------

	tools.push({
		name: 'mark_read',
		description: '将一封邮件标记为已读（可逆，直接执行）',
		risk: TOOL_RISK.WRITE_LOW,
		untrustedOutput: false,
		zod: { id: z.string().describe('邮件ID') },
		async handler({ id }) {
			await assertOwnedEmail(id);
			await emailService.read(c, { emailIds: [Number(id)] }, userId);
			await audit('mark_read', String(id));
			return { success: true };
		}
	});

	// ---------- 外发 / 破坏性写（runner 只会排队等确认） ----------

	tools.push({
		name: 'send_email',
		description: '发送一封新邮件（支持附件 base64）',
		risk: TOOL_RISK.WRITE,
		untrustedOutput: false,
		zod: {
			to: z.string().describe('收件人邮箱，多个用逗号分隔'),
			subject: z.string().describe('邮件主题'),
			content: z.string().describe('邮件正文（支持HTML）'),
			cc: z.string().optional().describe('抄送，多个用逗号分隔'),
			bcc: z.string().optional().describe('密送，多个用逗号分隔'),
			attachments: z.array(z.object({
				name: z.string().describe('附件文件名（含扩展名）'),
				content: z.string().describe('附件内容的 base64')
			})).optional().describe('附件列表')
		},
		async handler({ to, subject, content, cc, bcc, attachments }) {
			if (!(await requirePerm('email:send'))) throw new Error(t('unauthorized'));
			const accountId = await mainAccountId();
			const atts = (attachments || []).map(a => ({ filename: a.name, content: a.content }));
			const params = {
				accountId,
				receiveEmail: String(to).split(',').map(s => s.trim()).filter(Boolean),
				subject,
				content,
				text: '',
				name: '',
				sendType: '',
				emailId: 0,
				attachments: atts
			};
			if (cc) params.cc = String(cc).split(',').map(s => s.trim()).filter(Boolean);
			if (bcc) params.bcc = String(bcc).split(',').map(s => s.trim()).filter(Boolean);
			const data = await emailService.send(c, params, userId);
			await audit('send_email', subject);
			return { success: true, data };
		}
	});

	tools.push({
		name: 'reply_email',
		description: '回复一封收到的邮件',
		risk: TOOL_RISK.WRITE,
		untrustedOutput: false,
		zod: {
			emailId: z.number().describe('要回复的邮件ID'),
			text: z.string().describe('回复正文')
		},
		async handler({ emailId, text }) {
			if (!(await requirePerm('email:send'))) throw new Error(t('unauthorized'));
			const row = await assertOwnedEmail(emailId);
			if (Number(row.type) !== Number(emailConst.type.RECEIVE) || !row.sendEmail) {
				throw new Error(t('emailNotExist'));
			}
			const subject = /^(re|回复)\s*[:：]/i.test(row.subject || '') ? row.subject : `Re: ${row.subject || ''}`;
			const body = String(text || '');
			const content = body.split(/\r?\n/).map(line => {
				const escaped = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
				return escaped ? `<p>${escaped}</p>` : '<p><br></p>';
			}).join('');
			await emailService.send(c, {
				accountId: row.accountId,
				emailId: row.emailId,
				receiveEmail: [row.sendEmail],
				subject,
				text: body,
				content,
				sendType: 'reply',
				attachments: [],
				cc: [],
				bcc: []
			}, userId);
			await audit('reply_email', `#${row.emailId}`);
			return { success: true, emailId: Number(row.emailId), to: row.sendEmail, subject };
		}
	});

	tools.push({
		name: 'delete_email',
		description: '删除一封邮件（移到回收站）',
		risk: TOOL_RISK.WRITE,
		untrustedOutput: false,
		zod: { id: z.string().describe('邮件ID') },
		async handler({ id }) {
			if (!(await requirePerm('email:delete'))) throw new Error(t('unauthorized'));
			if (!(await allowAction('delete'))) throw new Error(t('mcpRateLimit'));
			await assertOwnedEmail(id);
			await emailService.delete(c, { emailIds: String(id), forceSoftDelete: true }, userId);
			await audit('delete_email', String(id));
			return { success: true };
		}
	});

	tools.push({
		name: 'delete_attachment',
		description: '删除一个附件（同时清理无引用的存储对象）',
		risk: TOOL_RISK.WRITE,
		untrustedOutput: false,
		zod: { attId: z.number().describe('附件ID') },
		async handler({ attId }) {
			if (!(await requirePerm('email:delete'))) throw new Error(t('unauthorized'));
			if (!(await allowAction('delete_att'))) throw new Error(t('mcpRateLimit'));
			const row = await c.env.db.prepare(
				'SELECT * FROM attachments WHERE att_id = ? AND user_id = ? LIMIT 1'
			).bind(Number(attId), Number(userId)).first();
			if (!row) throw new Error('附件不存在');
			await c.env.db.prepare('DELETE FROM attachments WHERE att_id = ? AND user_id = ?')
				.bind(Number(attId), Number(userId)).run();
			// 指向该附件的单附件分享同步失效，避免分享页继续引用已删除的附件
			await c.env.db.prepare(
				'UPDATE share SET status = 0 WHERE user_id = ? AND kind = 1 AND att_id = ?'
			).bind(Number(userId), Number(attId)).run();
			const ref = await c.env.db.prepare('SELECT COUNT(*) AS n FROM attachments WHERE key = ?')
				.bind(row.key).first();
			if (Number(ref?.n || 0) === 0) {
				try {
					await r2Service.delete(c, row.key);
				} catch (e) {
					console.warn('删除附件对象失败:', e?.message);
				}
			}
			await audit('delete_attachment', `att#${attId} ${row.filename || ''}`);
			return { success: true, attId: Number(attId) };
		}
	});

	tools.push({
		name: 'share_file',
		description: '为整封邮件或单个附件创建分享链接',
		risk: TOOL_RISK.WRITE,
		untrustedOutput: false,
		zod: {
			kind: z.enum(['email', 'att']).describe('分享对象：email=整封邮件，att=单个附件'),
			emailId: z.number().optional().describe('kind=email 时的邮件ID'),
			attId: z.number().optional().describe('kind=att 时的附件ID'),
			expireDays: z.number().optional().describe('有效天数，0 表示永久'),
			mode: z.enum(['link', 'code']).optional().describe('link=链接，code=取件码'),
			allowDownload: z.boolean().optional().describe('是否允许下载')
		},
		async handler({ kind, emailId, attId, expireDays, mode, allowDownload }) {
			if (!(await requirePerm('share:create'))) throw new Error(t('unauthorized'));
			const shareKind = kind === 'att' ? 1 : 0;
			if (shareKind === 0) await assertOwnedEmail(emailId);
			const data = await shareService.create(c, {
				kind: shareKind,
				emailId,
				attId,
				expireDays,
				mode,
				allowDownload
			}, userId);
			await audit('share_file', `${kind}:${kind === 'att' ? attId : emailId}`);
			return data;
		}
	});

	// ---------- 记忆（写记忆同样要确认，防止被邮件内容投毒） ----------

	tools.push({
		name: 'save_memory',
		description: '保存一条用户偏好或联系人/域名画像，供后续分类和摘要使用',
		risk: TOOL_RISK.WRITE,
		untrustedOutput: false,
		zod: {
			scope: z.enum(['user', 'contact', 'domain']).describe('记忆范围'),
			key: z.string().describe('记忆键，例如 contact:alice@example.com 或用偏好名'),
			value: z.string().describe('记忆内容')
		},
		async handler({ scope, key, value }) {
			await agentStore.upsertMemory(c, userId, { scope, key, value, source: auditVia });
			await audit('save_memory', `${scope}:${key}`);
			return { success: true };
		}
	});

	return tools;
}

export default { createToolRegistry, toolRisk, isKnownTool, TOOL_RISK };
