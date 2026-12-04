import orm from '../entity/orm';
import { userFile, share } from '../entity/share';
import { att } from '../entity/att';
import { and, eq } from 'drizzle-orm';
import BizError from '../error/biz-error';
import r2Service from './r2-service';
import attService from './att-service';
import fileUtils from '../utils/file-utils';
import constant from '../const/constant';
import { referenceConflictMessage } from '../utils/drive-utils';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
// 文件柜按用户配额：单文件 25MB 只能挡单次，挡不住批量写满 R2 与 user_file 表
const MAX_USER_TOTAL_BYTES = 1024 * 1024 * 1024;
const MAX_USER_FILES = 1000;

// 文件柜的类型筛选与展示共用一套扩展名口径；SQL 与 JS 都从这里生成，避免两边不一致
const TYPE_EXTS = {
	image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'jfif', 'avif'],
	pdf: ['pdf'],
	doc: ['doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'log'],
	sheet: ['xls', 'xlsx', 'ods', 'csv'],
	slide: ['ppt', 'pptx', 'odp'],
	archive: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz']
};

const TYPE_CASE_ALIAS = `CASE
	WHEN ${Object.entries(TYPE_EXTS).map(([type, exts]) =>
		`(${exts.map(ext => `lower({{col}}) LIKE '%.${ext}'`).join(' OR ')}) THEN '${type}'`
	).join('\n\tWHEN ')}
	ELSE 'other' END`;

function typeCase(column) {
	return TYPE_CASE_ALIAS.replace(/\{\{col\}\}/g, column);
}

export function classifyFilename(filename) {
	const ext = String(filename || '').split('.').pop().toLowerCase();
	for (const [type, exts] of Object.entries(TYPE_EXTS)) {
		if (exts.includes(ext)) return type;
	}
	return 'other';
}

function escapeLike(value) {
	return String(value).replace(/[\\%_]/g, match => '\\' + match);
}

const fileService = {

	// 附件内容按哈希去重，同一个 R2 key 可能被多封邮件、多个文件柜条目共用。
	// 删除原文件前必须全库统计（不限于当前用户），否则会连带弄坏别人的附件。
	async countObjectRefs(c, key, { attId = 0, fileId = 0 } = {}) {
		const row = await c.env.db.prepare(`
			SELECT
				(SELECT COUNT(*) FROM attachments WHERE key = ? AND att_id <> ?) AS attRefs,
				(SELECT COUNT(*) FROM user_file WHERE key = ? AND is_del = 0 AND file_id <> ?) AS fileRefs
		`).bind(key, attId, key, fileId).first();
		const attRefs = Number(row?.attRefs || 0);
		const fileRefs = Number(row?.fileRefs || 0);
		return { attRefs, fileRefs, total: attRefs + fileRefs };
	},

	// 文件柜统一列表：邮件附件（attachments.type=0）与单独上传（user_file）合并分页
	async list(c, params, userId) {
		const page = Math.max(1, Math.floor(Number(params.page) || 1));
		const size = Math.min(100, Math.max(1, Math.floor(Number(params.size) || 30)));
		const source = ['email', 'upload'].includes(params.source) ? params.source : '';
		const type = Object.keys(TYPE_EXTS).concat('other').includes(params.type) ? params.type : '';
		const keyword = String(params.keyword || '').trim().slice(0, 80);

		// 分享统计用「按用户聚合一次 + LEFT JOIN」，不再对每行跑 4 个相关子查询。
		// 聚合子查询走 idx_share_att_stats / idx_share_file_stats。
		const union = `
			SELECT
				a.att_id AS id,
				a.att_id AS attId,
				0 AS fileId,
				'email' AS source,
				a.filename AS filename,
				a.mime_type AS mimeType,
				a.size AS size,
				a.create_time AS createTime,
				a.email_id AS emailId,
				a.account_id AS accountId,
				COALESCE(e.subject, '') AS subject,
				a.key AS key,
				COALESCE(ss.shareCount, 0) AS shareCount,
				COALESCE(ss.activeShareCount, 0) AS activeShareCount,
				COALESCE(ss.shareViewCount, 0) AS shareViewCount,
				COALESCE(ss.shareDownloadCount, 0) AS shareDownloadCount
			FROM attachments a
			LEFT JOIN email e ON e.email_id = a.email_id AND e.user_id = a.user_id
			LEFT JOIN (
				SELECT att_id AS target_id,
					COUNT(*) AS shareCount,
					SUM(CASE WHEN status = 1
						AND (expire_time IS NULL OR expire_time > datetime('now'))
						AND (view_limit = 0 OR view_count < view_limit)
						AND (download_limit = 0 OR download_count < download_limit)
						THEN 1 ELSE 0 END) AS activeShareCount,
					COALESCE(SUM(view_count), 0) AS shareViewCount,
					COALESCE(SUM(download_count), 0) AS shareDownloadCount
				FROM share WHERE user_id = ? AND kind = 1 GROUP BY att_id
			) ss ON ss.target_id = a.att_id
			WHERE a.user_id = ? AND a.type = 0
				AND NOT EXISTS (SELECT 1 FROM file_hidden h WHERE h.user_id = a.user_id AND h.att_id = a.att_id)
			UNION ALL
			SELECT
				f.file_id AS id,
				0 AS attId,
				f.file_id AS fileId,
				'upload' AS source,
				f.filename AS filename,
				f.mime_type AS mimeType,
				f.size AS size,
				f.create_time AS createTime,
				0 AS emailId,
				0 AS accountId,
				'' AS subject,
				f.key AS key,
				COALESCE(ss.shareCount, 0) AS shareCount,
				COALESCE(ss.activeShareCount, 0) AS activeShareCount,
				COALESCE(ss.shareViewCount, 0) AS shareViewCount,
				COALESCE(ss.shareDownloadCount, 0) AS shareDownloadCount
			FROM user_file f
			LEFT JOIN (
				SELECT file_id AS target_id,
					COUNT(*) AS shareCount,
					SUM(CASE WHEN status = 1
						AND (expire_time IS NULL OR expire_time > datetime('now'))
						AND (view_limit = 0 OR view_count < view_limit)
						AND (download_limit = 0 OR download_count < download_limit)
						THEN 1 ELSE 0 END) AS activeShareCount,
					COALESCE(SUM(view_count), 0) AS shareViewCount,
					COALESCE(SUM(download_count), 0) AS shareDownloadCount
				FROM share WHERE user_id = ? AND kind = 2 GROUP BY file_id
			) ss ON ss.target_id = f.file_id
			WHERE f.user_id = ? AND f.is_del = 0
		`;

		const where = [];
		const whereParams = [];
		if (source) {
			where.push('t.source = ?');
			whereParams.push(source);
		}
		if (type) {
			where.push(`(${typeCase('t.filename')}) = ?`);
			whereParams.push(type);
		}
		if (keyword) {
			where.push(`lower(t.filename) LIKE ? ESCAPE '\\'`);
			whereParams.push(`%${escapeLike(keyword.toLowerCase())}%`);
		}
		const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

		const countSql = `SELECT COUNT(*) AS total FROM (${union}) t ${whereSql}`;
		const listSql = `
			SELECT * FROM (${union}) t
			${whereSql}
			ORDER BY t.createTime DESC, t.id DESC
			LIMIT ? OFFSET ?
		`;

		const countRow = await c.env.db.prepare(countSql)
			.bind(userId, userId, userId, userId, ...whereParams).first();
		const { results } = await c.env.db.prepare(listSql)
			.bind(userId, userId, userId, userId, ...whereParams, size, (page - 1) * size).all();

		// 签名互不依赖，并发签；保持原顺序
		const list = await Promise.all((results || []).map(async row => {
			const item = {
				id: `${row.source}:${row.id}`,
				source: row.source,
				attId: row.attId,
				fileId: row.fileId,
				filename: row.filename,
				mimeType: row.mimeType,
				size: row.size,
				type: classifyFilename(row.filename),
				createTime: row.createTime,
				emailId: row.emailId,
				accountId: row.accountId,
				subject: row.subject,
				shareCount: Number(row.shareCount || 0),
				activeShareCount: Number(row.activeShareCount || 0),
				viewCount: Number(row.shareViewCount || 0),
				downloadCount: Number(row.shareDownloadCount || 0)
			};
			// 复用现有签名下载通道，不另开一套鉴权
			item.url = await attService.signKey(c, row.key, userId);
			return item;
		}));

		return { list, total: Number(countRow?.total || 0), page, size };
	},

	// 文件柜用量：上传前校验配额，前端/管理端也可单独查询
	async usage(c, userId) {
		const row = await c.env.db.prepare(`
			SELECT COUNT(*) AS fileCount, COALESCE(SUM(size), 0) AS totalBytes
			FROM user_file WHERE user_id = ? AND is_del = 0
		`).bind(userId).first();
		return {
			fileCount: Number(row?.fileCount || 0),
			totalBytes: Number(row?.totalBytes || 0),
			maxFiles: MAX_USER_FILES,
			maxTotalBytes: MAX_USER_TOTAL_BYTES
		};
	},

	async upload(c, params, userId) {
		const filename = String(params.filename || '').trim().slice(0, 200);
		if (!filename) throw new BizError('文件名不能为空', 400);

		const raw = String(params.content || '');
		const base64 = raw.startsWith('data:') ? raw.split(',')[1] || '' : raw;
		if (!base64) throw new BizError('文件内容为空', 400);

		let buff;
		try {
			buff = fileUtils.base64ToUint8Array(base64);
		} catch {
			throw new BizError('文件内容不是合法的 base64', 400);
		}
		if (!buff.length) throw new BizError('文件内容为空', 400);
		if (buff.length > MAX_UPLOAD_BYTES) throw new BizError('单个文件不能超过 25MB', 413);

		const usage = await this.usage(c, userId);
		if (usage.fileCount + 1 > MAX_USER_FILES) {
			throw new BizError(`文件柜最多保存 ${MAX_USER_FILES} 个文件，请先删除一些文件`, 413);
		}
		if (usage.totalBytes + buff.length > MAX_USER_TOTAL_BYTES) {
			throw new BizError('文件柜空间已用满（上限 1GB），请先删除一些文件', 413);
		}

		const contentType = /^[\w.+-]+\/[\w.+-]+$/.test(String(params.contentType || ''))
			? String(params.contentType)
			: 'application/octet-stream';

		// 与邮件附件同一套 key 规则：内容哈希 + 扩展名，天然去重
		const key = constant.ATTACHMENT_PREFIX + await fileUtils.getBuffHash(buff) + fileUtils.getExtFileName(filename);
		await r2Service.putObj(c, key, buff, {
			contentType,
			contentDisposition: `attachment; filename="${filename.replace(/["\\\r\n]/g, '_')}"`
		});

		const row = await orm(c).insert(userFile).values({
			userId,
			key,
			filename,
			mimeType: contentType,
			size: buff.length,
			source: 'upload'
		}).returning().get();

		return {
			...row,
			type: classifyFilename(filename),
			url: await attService.signKey(c, key, userId)
		};
	},

	// 邮件附件默认只做「文件柜移除」：不删 attachments 行、不删 R2 对象，邮件正文和附件仍可正常使用。
	// deleteObject=true 时才回收 R2 对象，并且只允许在没有任何其它引用时执行。
	async hideAttachment(c, attId, userId, deleteObject = false) {
		const id = Number(attId);
		const row = await orm(c).select().from(att)
			.where(and(eq(att.attId, id), eq(att.userId, userId), eq(att.type, 0)))
			.get();
		if (!row) throw new BizError('附件不存在', 404);

		if (deleteObject) {
			const refs = await this.countObjectRefs(c, row.key, { attId: id });
			if (refs.total > 0) throw new BizError(referenceConflictMessage(refs), 409);
		}

		await c.env.db.prepare('INSERT OR IGNORE INTO file_hidden (user_id, att_id) VALUES (?, ?)')
			.bind(userId, id).run();
		// 该附件已从文件柜移除，直接指向它的单附件分享同步失效；整封邮件分享不受影响
		await orm(c).update(share).set({ status: 0 })
			.where(and(eq(share.userId, userId), eq(share.kind, 1), eq(share.attId, id))).run();

		if (deleteObject) {
			// 删除前再确认一次：前面几次 DB 写入期间可能有并发上传/收信插入同 key 引用
			const recheck = await this.countObjectRefs(c, row.key, { attId: id });
			if (recheck.total > 0) throw new BizError(referenceConflictMessage(recheck), 409);
			await r2Service.delete(c, row.key);
		}
		return { attId: id, deletedObject: !!deleteObject };
	},

	async remove(c, fileId, userId, deleteObject = false) {
		const id = Number(fileId);
		const row = await orm(c).select().from(userFile)
			.where(and(eq(userFile.fileId, id), eq(userFile.userId, userId), eq(userFile.isDel, 0)))
			.get();
		if (!row) throw new BizError('文件不存在', 404);

		if (deleteObject) {
			const refs = await this.countObjectRefs(c, row.key, { fileId: id });
			if (refs.total > 0) throw new BizError(referenceConflictMessage(refs), 409);
		}

		// 先原子标记删除，作为该行的执行声明，避免并发请求重复处理同一文件
		const marked = await c.env.db.prepare(
			'UPDATE user_file SET is_del = 1 WHERE file_id = ? AND user_id = ? AND is_del = 0'
		).bind(id, userId).run();
		if (Number(marked?.meta?.changes || 0) === 0) throw new BizError('文件不存在或已删除', 404);

		if (deleteObject) {
			try {
				// 删除前再确认一次：标记期间可能有并发上传/收信插入同 key 引用
				const recheck = await this.countObjectRefs(c, row.key, { fileId: id });
				if (recheck.total > 0) throw new BizError(referenceConflictMessage(recheck), 409);
				await r2Service.delete(c, row.key);
			} catch (e) {
				// 对象没删掉就回滚状态，保证文件柜与 R2 一致，方便重试
				await c.env.db.prepare(
					'UPDATE user_file SET is_del = 0 WHERE file_id = ? AND user_id = ?'
				).bind(id, userId).run().catch(() => {});
				throw e;
			}
		}

		// 文件没了，指向它的分享必须同步失效，不能继续下载
		await orm(c).update(share).set({ status: 0 })
			.where(and(eq(share.userId, userId), eq(share.kind, 2), eq(share.fileId, id))).run();

		return { fileId: id, deletedObject: !!deleteObject };
	}
};

export default fileService;
