/**
 * 会话（thread）键推导。
 *
 * 优先级与客户端 / 服务端读取顺序保持一致：
 *   1. References 的第一个 Message-ID（RFC 5322 里它是会话根）
 *   2. In-Reply-To
 *   3. 自身 Message-ID
 *   4. 规范化主题 + 参与人集合 + 30 天时间桶（兜底）
 *
 * 第 4 条只用于完全缺失邮件头的老邮件：同主题同参与人的「对账单/发票」如果
 * 不加时间窗会被并成一个巨型会话，所以用 30 天 epoch 桶把兜底线程限制在一个
 * 时间片内。桶边界是固定步长，跨边界的相邻邮件可能被拆开，这是有意的取舍。
 */

const THREAD_FALLBACK_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const SUBJECT_PREFIX = /^\s*(?:(?:re|fw|fwd|sv|回复|答复|回覆|转发|轉寄|转寄)\s*(?:\[\d+\]|\(\d+\))?\s*[:：]\s*)+/i;

/** 统一 Message-ID：去尖括号、空白，转小写 */
export function normalizeMessageId(value) {
	if (!value) return '';
	const text = Array.isArray(value) ? value.join(' ') : String(value);
	const match = text.match(/<([^<>]+)>/);
	const raw = match ? match[1] : text;
	return raw.replace(/\s+/g, '').toLowerCase();
}

/** 解析 References / In-Reply-To 里的 Message-ID 列表 */
export function parseMessageIdList(value) {
	if (!value) return [];
	if (Array.isArray(value)) {
		return value.map(item => normalizeMessageId(item)).filter(Boolean);
	}
	const text = String(value);
	const ids = [];
	const re = /<([^<>]+)>/g;
	let match;
	while ((match = re.exec(text))) {
		const id = normalizeMessageId(match[1]);
		if (id) ids.push(id);
	}
	if (ids.length === 0) {
		for (const token of text.split(/[\s,]+/)) {
			const id = normalizeMessageId(token);
			if (id) ids.push(id);
		}
	}
	return ids;
}

/** 去掉 Re:/Fwd:/回复:/转发: 等前缀，压缩空白并转小写 */
export function normalizeThreadSubject(value) {
	let text = String(value || '').replace(/\s+/g, ' ').trim();
	let previous;
	do {
		previous = text;
		text = text.replace(SUBJECT_PREFIX, '');
	} while (text !== previous);
	return text.slice(0, 200).toLowerCase();
}

function toAddressList(value) {
	if (!value) return [];
	if (Array.isArray(value)) return value;
	if (typeof value !== 'string') return [];
	const text = value.trim();
	if (!text) return [];
	if (text.startsWith('[') || text.startsWith('{')) {
		try {
			const parsed = JSON.parse(text);
			return Array.isArray(parsed) ? parsed : [parsed];
		} catch (e) {
			// 坏 JSON 走下面的正则兜底
		}
	}
	return (text.match(/[^\s,;<>"']+@[^\s,;<>"']+/g) || []).map(address => ({ address }));
}

function collectParticipants(row) {
	const set = new Set();
	const add = value => {
		const address = String(value || '').trim().toLowerCase();
		if (address && address.includes('@')) set.add(address);
	};
	add(row.sendEmail || row.send_email);
	add(row.toEmail || row.to_email);
	for (const list of [row.recipient, row.cc]) {
		for (const item of toAddressList(list)) {
			add(typeof item === 'string' ? item : item?.address || item?.email);
		}
	}
	return Array.from(set).sort();
}

function timeBucket(value) {
	const time = value instanceof Date ? value.getTime() : Date.parse(value);
	if (!Number.isFinite(time)) return Math.floor(Date.now() / THREAD_FALLBACK_WINDOW_MS);
	return Math.floor(time / THREAD_FALLBACK_WINDOW_MS);
}

/**
 * 纯函数：只依赖邮件自身字段，保证历史回填与新邮件写入得到同一口径。
 * @param {object} row camelCase 或 snake_case 均可
 * @returns {string}
 */
export function deriveThreadKey(row = {}) {
	const references = parseMessageIdList(row.relation || row.references);
	if (references.length > 0) return 'm:' + references[0];

	const inReplyTo = parseMessageIdList(row.inReplyTo ?? row.in_reply_to);
	if (inReplyTo.length > 0) return 'm:' + inReplyTo[inReplyTo.length - 1];

	const own = normalizeMessageId(row.messageId ?? row.message_id);
	if (own) return 'm:' + own;

	const subject = normalizeThreadSubject(row.subject);
	if (subject) {
		const participants = collectParticipants(row);
		const time = row.createTime || row.create_time || row.date;
		return `s:${subject}|p:${participants.join(',')}|w:${timeBucket(time)}`.slice(0, 500);
	}

	const id = row.emailId ?? row.email_id ?? row.mailId ?? row.mail_id ?? '';
	return 'e:' + id;
}

export const __test__ = { THREAD_FALLBACK_WINDOW_MS, timeBucket };
