import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import { deriveThreadKey, normalizeMessageId } from '../utils/thread-utils';

const BACKFILL_BATCH = 200;
const BACKFILL_KEY_MAX = 2000;
const BACKFILL_SUMMARY_MAX = 50;
const SUMMARY_PAGE_MAX = 50;
const THREAD_DETAIL_LIMIT = 200;
const WARMUP_LEASE_KEY = 'thread:backfill';
const WARMUP_LEASE_SECONDS = 240;
// 回填完成标记：一轮回填全 0 后写入 KV，cron 直接短路，避免每 5 分钟空跑全表扫描。
// 只做 24 小时复核而不是永久停止，保留自愈能力（漏掉的历史邮件仍会被补回）。
// 注意：会话规则（deriveThreadKey）变更后需清掉该标记，否则旧 thread_key 不会重算。
const WARMUP_MARKER_KEY = 'thread:backfill:done';
const WARMUP_RECHECK_MS = 24 * 60 * 60 * 1000;

/**
 * 会话汇总只覆盖收件箱口径：收到的、未删除、非垃圾邮件。
 * 这样 count/unread 与「按会话」入口（收件箱）的过滤条件一致，
 * 删除/恢复、移入移出垃圾、已读/未读都能用单条增量 SQL 维护。
 */
export function inInboxScope(row) {
	if (!row) return false;
	const userId = Number(row.userId ?? row.user_id ?? 0);
	const type = Number(row.type ?? 0);
	const isDel = Number(row.isDel ?? row.is_del ?? 0);
	const spam = Number(row.spam ?? 0);
	return userId > 0 && type === 0 && isDel === 0 && spam === 0;
}

function isUnread(row) {
	return Number(row.unread ?? 0) === 0;
}

function threadKeyOf(row) {
	return String(row.threadKey ?? row.thread_key ?? '');
}

// LIKE 通配符转义：搜索 "%" / "_" 时按字面匹配，避免整表命中（与 file-service 口径一致）
function escapeLike(value) {
	return String(value).replace(/[\\%_]/g, match => '\\' + match);
}

/** 收信/恢复：单条 UPSERT 增量维护，不读改写 */
export async function addToThread(c, row) {
	if (!inInboxScope(row)) return;
	const threadKey = threadKeyOf(row);
	if (!threadKey) return;
	await c.env.db.prepare(`
		INSERT INTO thread_summary (
			user_id, thread_key, email_count, unread_count, latest_email_id, latest_time,
			subject, name, send_email, category, status, type
		) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(user_id, thread_key) DO UPDATE SET
			email_count = email_count + 1,
			unread_count = unread_count + excluded.unread_count,
			subject = CASE WHEN excluded.latest_email_id > latest_email_id THEN excluded.subject ELSE subject END,
			name = CASE WHEN excluded.latest_email_id > latest_email_id THEN excluded.name ELSE name END,
			send_email = CASE WHEN excluded.latest_email_id > latest_email_id THEN excluded.send_email ELSE send_email END,
			category = CASE WHEN excluded.latest_email_id > latest_email_id THEN excluded.category ELSE category END,
			status = CASE WHEN excluded.latest_email_id > latest_email_id THEN excluded.status ELSE status END,
			latest_time = CASE WHEN excluded.latest_email_id > latest_email_id THEN excluded.latest_time ELSE latest_time END,
			latest_email_id = CASE WHEN excluded.latest_email_id > latest_email_id THEN excluded.latest_email_id ELSE latest_email_id END
	`).bind(
		Number(row.userId ?? row.user_id),
		threadKey,
		isUnread(row) ? 1 : 0,
		Number(row.emailId ?? row.email_id),
		row.createTime ?? row.create_time ?? null,
		row.subject || '',
		row.name || '',
		row.sendEmail ?? row.send_email ?? '',
		row.category || 'primary',
		Number(row.status ?? 0),
		Number(row.type ?? 0)
	).run();
}

/**
 * 离开收件箱（删除 / 移入垃圾 / 硬删除）：计数 -1，未读 -1；
 * 如果删的正好是最新一封，把 latest_email_id 置 0 后按需重算。
 */
export async function removeFromThread(c, row) {
	if (!inInboxScope(row)) return;
	const threadKey = threadKeyOf(row);
	if (!threadKey) return;
	const state = await c.env.db.prepare(`
		UPDATE thread_summary
		SET email_count = MAX(email_count - 1, 0),
			unread_count = MAX(unread_count - ?, 0),
			latest_email_id = CASE WHEN latest_email_id = ? THEN 0 ELSE latest_email_id END
		WHERE user_id = ? AND thread_key = ?
		RETURNING email_count, latest_email_id
	`).bind(
		isUnread(row) ? 1 : 0,
		Number(row.emailId ?? row.email_id),
		Number(row.userId ?? row.user_id),
		threadKey
	).first();

	if (!state) return;
	if (Number(state.email_count) <= 0) {
		await c.env.db.prepare('DELETE FROM thread_summary WHERE user_id = ? AND thread_key = ?')
			.bind(Number(row.userId ?? row.user_id), threadKey).run();
		return;
	}
	if (Number(state.latest_email_id) === 0) {
		await refreshThreadSummary(c, Number(row.userId ?? row.user_id), threadKey);
	}
}

/** 已读/未读切换：按会话一次加减，不逐封重算 */
export async function changeUnreadCount(c, userId, threadKey, delta) {
	if (!userId || !threadKey || !delta) return;
	await c.env.db.prepare(`
		UPDATE thread_summary SET unread_count = MAX(unread_count + ?, 0)
		WHERE user_id = ? AND thread_key = ?
	`).bind(delta, userId, threadKey).run();
}

/** 分类变化：只有最新一封需要同步列表展示字段 */
export async function updateLatestCategory(c, userId, threadKey, emailId, category) {
	if (!userId || !threadKey) return;
	await c.env.db.prepare(`
		UPDATE thread_summary SET category = ?
		WHERE user_id = ? AND thread_key = ? AND latest_email_id = ?
	`).bind(category, userId, threadKey, Number(emailId)).run();
}

/**
 * 按 email 表重算一个会话的汇总（回填 / 删除最新一封时使用）。
 * 没有收件箱邮件就删掉汇总行，不留空壳。
 */
export async function refreshThreadSummary(c, userId, threadKey) {
	if (!userId || !threadKey) return;
	const agg = await c.env.db.prepare(`
		SELECT COUNT(*) AS emailCount,
			SUM(CASE WHEN unread = 0 THEN 1 ELSE 0 END) AS unreadCount,
			MAX(email_id) AS latestId
		FROM email
		WHERE user_id = ? AND thread_key = ? AND type = 0 AND is_del = 0 AND spam = 0
	`).bind(userId, threadKey).first();

	const emailCount = Number(agg?.emailCount) || 0;
	if (emailCount <= 0) {
		await c.env.db.prepare('DELETE FROM thread_summary WHERE user_id = ? AND thread_key = ?')
			.bind(userId, threadKey).run();
		return;
	}

	const latestId = Number(agg.latestId);
	const latest = await c.env.db.prepare(`
		SELECT subject, name, send_email AS sendEmail, category, status, type, create_time AS createTime
		FROM email WHERE email_id = ?
	`).bind(latestId).first();

	await c.env.db.prepare(`
		INSERT INTO thread_summary (
			user_id, thread_key, email_count, unread_count, latest_email_id, latest_time,
			subject, name, send_email, category, status, type
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(user_id, thread_key) DO UPDATE SET
			email_count = excluded.email_count,
			unread_count = excluded.unread_count,
			latest_email_id = excluded.latest_email_id,
			latest_time = excluded.latest_time,
			subject = excluded.subject,
			name = excluded.name,
			send_email = excluded.send_email,
			category = excluded.category,
			status = excluded.status,
			type = excluded.type
	`).bind(
		userId, threadKey, emailCount, Number(agg.unreadCount) || 0, latestId, latest?.createTime ?? null,
		latest?.subject || '', latest?.name || '', latest?.sendEmail || '',
		latest?.category || 'primary', Number(latest?.status ?? 0), Number(latest?.type ?? 0)
	).run();
}

/**
 * 分批回填历史邮件 thread_key。
 * 单批 200 行，用 db.batch 提交，避免一次大事务；maxRows 限制单次写入量。
 */
export async function backfillThreadKeys(c, userId = null, maxRows = BACKFILL_KEY_MAX) {
	let updated = 0;
	while (updated < maxRows) {
		const filter = userId ? 'AND user_id = ?' : '';
		const binds = userId ? [userId, BACKFILL_BATCH] : [BACKFILL_BATCH];
		const { results = [] } = await c.env.db.prepare(`
			SELECT email_id, message_id, in_reply_to, relation, subject,
				send_email, to_email, recipient, cc, create_time
			FROM email
			WHERE (thread_key IS NULL OR thread_key = '') ${filter}
			ORDER BY email_id ASC
			LIMIT ?
		`).bind(...binds).all();

		if (results.length === 0) break;

		const statements = results.map(row => c.env.db.prepare(
			'UPDATE email SET thread_key = ? WHERE email_id = ?'
		).bind(deriveThreadKey(row), row.email_id));
		await c.env.db.batch(statements);

		updated += results.length;
		if (results.length < BACKFILL_BATCH) break;
	}
	return updated;
}

/**
 * 为还没有汇总行的会话建汇总。列表只显示已回填的会话，
 * 未回填邮件在「按邮件」视图仍然可见，不会出现邮件消失。
 */
export async function backfillThreadSummaries(c, userId = null, maxThreads = BACKFILL_SUMMARY_MAX) {
	const filter = userId ? 'AND e.user_id = ?' : '';
	const binds = userId ? [userId, maxThreads] : [maxThreads];
	const { results = [] } = await c.env.db.prepare(`
		SELECT e.user_id AS userId, e.thread_key AS threadKey, MAX(e.email_id) AS latestId
		FROM email e
		WHERE e.thread_key <> '' AND e.type = 0 AND e.is_del = 0 AND e.spam = 0 ${filter}
			AND NOT EXISTS (
				SELECT 1 FROM thread_summary t WHERE t.user_id = e.user_id AND t.thread_key = e.thread_key
			)
		GROUP BY e.user_id, e.thread_key
		ORDER BY latestId DESC
		LIMIT ?
	`).bind(...binds).all();

	for (const row of results) {
		await refreshThreadSummary(c, Number(row.userId), row.threadKey);
	}
	return results.length;
}

/**
 * 会话回填的跨请求原子租约：D1 单条 UPSERT，只有租约已过期才能续期成功。
 * 多个 cron 并发时只有一个能拿到租约，避免同一批历史邮件被重复扫描/写入。
 */
async function acquireLease(c, key, seconds) {
	const now = new Date();
	const nowIso = now.toISOString();
	const untilIso = new Date(now.getTime() + seconds * 1000).toISOString();
	try {
		const res = await c.env.db.prepare(`
			INSERT INTO task_lease (lease_key, lease_until) VALUES (?, ?)
			ON CONFLICT(lease_key) DO UPDATE SET lease_until = excluded.lease_until
			WHERE task_lease.lease_until < ?
		`).bind(key, untilIso, nowIso).run();
		return Number(res?.meta?.changes ?? res?.changes ?? 0) > 0;
	} catch (e) {
		// 迁移未执行时退化为直接回填，避免历史会话一直不可见
		console.warn('thread backfill lease unavailable', { message: e?.message });
		return true;
	}
}

/** 读回填完成标记，返回上次完成的毫秒时间戳；没有标记或 KV 不可用时返回 0 */
async function readWarmupMarker(c) {
	try {
		const marker = await c.env.kv?.get(WARMUP_MARKER_KEY, { type: 'json' });
		const doneAt = Number(marker?.doneAt);
		return Number.isFinite(doneAt) && doneAt > 0 ? doneAt : 0;
	} catch (e) {
		console.warn('thread backfill marker unavailable', { message: e?.message });
		return 0;
	}
}

async function writeWarmupMarker(c) {
	try {
		await c.env.kv?.put(WARMUP_MARKER_KEY, JSON.stringify({ doneAt: Date.now() }));
	} catch (e) {
		// 标记只是性能优化，写失败最多退回原来的每轮回填
		console.warn('thread backfill marker write failed', { message: e?.message });
	}
}

/**
 * 后台回填历史会话：由 cron 触发，不再挂在 /email/threads 请求的 waitUntil 上。
 * 每轮只处理一批全局数据；租约 4 分钟，配合 5 分钟 cron 不会重复执行。
 * 回填已完成后 24 小时内直接短路（只读 KV，不碰 D1）；超过 24 小时复核一次。
 */
export async function warmupAll(c) {
	const doneAt = await readWarmupMarker(c);
	if (doneAt && Date.now() - doneAt < WARMUP_RECHECK_MS) {
		return { skipped: true, reason: 'completed', keysUpdated: 0, threadsUpdated: 0 };
	}
	if (!(await acquireLease(c, WARMUP_LEASE_KEY, WARMUP_LEASE_SECONDS))) {
		return { skipped: true, keysUpdated: 0, threadsUpdated: 0 };
	}
	const keysUpdated = await backfillThreadKeys(c, null, BACKFILL_KEY_MAX);
	const threadsUpdated = await backfillThreadSummaries(c, null, BACKFILL_SUMMARY_MAX);
	// 全 0 说明没有待回填数据，写标记让后续 cron 短路；有更新则保持旧标记，
	// 下一次 cron 因时间戳过期会继续处理，直到补完再落新标记。
	if (keysUpdated === 0 && threadsUpdated === 0) {
		await writeWarmupMarker(c);
	}
	return { skipped: false, keysUpdated, threadsUpdated };
}

/**
 * 新邮件入库时解析会话键：
 * References 直接取根；只有 In-Reply-To 时查一次父邮件的 thread_key，
 * 让「父 -> 子 -> 孙」在没有 References 的客户端里也能并到同一个根。
 */
export async function resolveThreadKey(c, row, userId) {
	const key = deriveThreadKey(row);
	// References / 自身 Message-ID 已能确定根，不需要额外读
	const hasReferences = String(row.relation || row.references || '').trim() !== '';
	if (hasReferences || !key.startsWith('m:')) return key;

	const inReplyTo = normalizeMessageId(row.inReplyTo ?? row.in_reply_to);
	if (!inReplyTo) return key;

	const parent = await c.env.db.prepare(`
		SELECT thread_key, message_id FROM email
		WHERE user_id = ? AND (message_id = ? OR message_id = ?)
		ORDER BY email_id DESC LIMIT 1
	`).bind(userId, inReplyTo, `<${inReplyTo}>`).first();

	if (parent) {
		const parentMessageId = normalizeMessageId(parent.message_id);
		return parent.thread_key || (parentMessageId ? 'm:' + parentMessageId : key);
	}
	return key;
}

/** 汇总表列表过滤：与收件箱口径一致，搜索只匹配最新一封的可展示字段 */
export function buildSummaryFilters(params) {
	const where = ['t.user_id = ?'];
	const binds = [params.userId];

	if (params.category && params.category !== 'all' && params.category !== 'spam') {
		where.push('t.category = ?');
		binds.push(params.category);
	}
	if (params.status !== undefined && params.status !== null && params.status !== '') {
		where.push('t.status = ?');
		binds.push(Number(params.status));
	}
	if (params.startDate) {
		where.push('t.latest_time >= ?');
		binds.push(params.startDate);
	}
	if (params.endDate) {
		where.push('t.latest_time <= ?');
		binds.push(params.endDate);
	}
	const keyword = String(params.text || '').trim();
	if (keyword) {
		const like = '%' + escapeLike(keyword) + '%';
		const fieldMap = {
			subject: ['t.subject'],
			sender: ['t.name'],
			senderAddress: ['t.send_email'],
			recipientAddress: ['t.subject', 't.name', 't.send_email'],
			content: ['t.subject', 't.name', 't.send_email'],
			all: ['t.subject', 't.name', 't.send_email']
		};
		const fields = fieldMap[params.searchType] || fieldMap.all;
		where.push('(' + fields.map(field => `${field} COLLATE NOCASE LIKE ? ESCAPE '\\'`).join(' OR ') + ')');
		for (const _ of fields) binds.push(like);
	}
	return { where, binds };
}

/**
 * 会话列表：只读 thread_summary，按 latest_time 索引取一页。
 * 多取一条判断 hasMore，避免再跑 COUNT(*) 全表统计。
 */
export async function listThreads(c, params) {
	const size = Math.min(Math.max(Number(params.size) || SUMMARY_PAGE_MAX, 1), SUMMARY_PAGE_MAX);
	const page = Math.max(Number(params.page) || 1, 1);
	const offset = (page - 1) * size;
	const timeSort = Number(params.timeSort) || 0;

	const { where, binds } = buildSummaryFilters(params);
	const order = timeSort
		? 't.latest_time ASC, t.latest_email_id ASC'
		: 't.latest_time DESC, t.latest_email_id DESC';

	const rows = await c.env.db.prepare(`
		SELECT t.thread_key AS threadKey, t.email_count AS threadCount, t.unread_count AS unreadCount,
			t.latest_email_id AS emailId, t.latest_time AS createTime, t.subject, t.name,
			t.send_email AS sendEmail, t.category, t.status, t.type,
			s.star_id AS starId
		FROM thread_summary t
		LEFT JOIN star s ON s.email_id = t.latest_email_id AND s.user_id = t.user_id
		WHERE ${where.join(' AND ')}
		ORDER BY ${order}
		LIMIT ? OFFSET ?
	`).bind(...binds, size + 1, offset).all();

	const resultRows = rows.results || [];
	const hasMore = resultRows.length > size;
	const list = resultRows.slice(0, size).map(row => ({
		...row,
		threadCount: Number(row.threadCount) || 1,
		unreadCount: Number(row.unreadCount) || 0,
		isStar: row.starId != null ? 1 : 0
	}));

	return { list, hasMore };
}

/** 会话详情：走 idx_email_thread，按时间正序返回该会话下的邮件摘要 */
export async function threadDetail(c, params) {
	const userId = params.userId;
	const threadKey = String(params.threadKey || '').trim();
	if (!threadKey) throw new BizError(t('emailNotExist'));

	const rows = await c.env.db.prepare(`
		SELECT e.email_id AS emailId, e.thread_key AS threadKey, e.subject, e.name,
			e.send_email AS sendEmail, e.to_email AS toEmail, e.recipient, e.cc,
			e.type, e.status, e.unread, e.spam, e.category, e.create_time AS createTime,
			substr(COALESCE(e.text, ''), 1, 300) AS text
		FROM email e
		WHERE e.user_id = ? AND e.thread_key = ? AND e.is_del = 0
		ORDER BY e.email_id DESC
		LIMIT ?
	`).bind(userId, threadKey, THREAD_DETAIL_LIMIT).all();

	// 超过上限的会话优先保留最新邮件；对外仍按时间正序返回，与旧行为保持一致
	return { threadKey, list: (rows.results || []).reverse() };
}

export const __test__ = {
	BACKFILL_BATCH, BACKFILL_KEY_MAX, BACKFILL_SUMMARY_MAX, THREAD_DETAIL_LIMIT,
	inInboxScope, buildSummaryFilters
};
