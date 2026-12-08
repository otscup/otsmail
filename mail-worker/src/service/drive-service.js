import BizError from '../error/biz-error';
import r2Service from './r2-service';
import { encryptSecret, decryptSecret } from '../agent/crypto-box';
import {
	buildDriveAuthUrl,
	hasDriveScope,
	normalizeBackupItems,
	normalizeBackupOptions,
	DRIVE_FOLDER_NAME
} from '../utils/drive-utils';

// OAuth state 只活 10 分钟，且和发起授权的 userId 绑定，防止回调被换人重放
const STATE_PREFIX = 'drive:oauth:';
const STATE_TTL = 600;
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';

function config(c) {
	const clientId = String(c.env.google_client_id || '').trim();
	const clientSecret = String(c.env.google_client_secret || '').trim();
	const redirectUri = String(c.env.google_drive_callback_url || c.env.google_callback_url || '').trim();
	return { clientId, clientSecret, redirectUri, configured: !!(clientId && clientSecret && redirectUri) };
}

function itemId(item) {
	return item.source === 'email' ? item.attId : item.fileId;
}

function itemColumn(item) {
	return item.source === 'email' ? 'att_id' : 'file_id';
}

const driveService = {

	async account(c, userId) {
		return c.env.db.prepare('SELECT * FROM drive_account WHERE user_id = ?').bind(userId).first();
	},

	async stats(c, userId) {
		const row = await c.env.db.prepare(`
			SELECT
				(SELECT COUNT(*) FROM drive_backup WHERE user_id = ? AND status = 1) AS successCount,
				(SELECT COALESCE(SUM(size), 0) FROM drive_backup WHERE user_id = ? AND status = 1) AS totalBytes,
				(SELECT COUNT(*) FROM drive_backup WHERE user_id = ? AND status = 2) AS failedCount,
				(SELECT MAX(update_time) FROM drive_backup WHERE user_id = ? AND status = 1) AS lastTime
		`).bind(userId, userId, userId, userId).first();
		return {
			successCount: Number(row?.successCount || 0),
			totalBytes: Number(row?.totalBytes || 0),
			failedCount: Number(row?.failedCount || 0),
			lastTime: row?.lastTime || ''
		};
	},

	// 还有多少附件/文件从未成功备份，用于前端显示进度
	async remainingCount(c, userId) {
		const row = await c.env.db.prepare(`
			SELECT (
				(SELECT COUNT(*) FROM attachments a
					WHERE a.user_id = ? AND a.type = 0
					AND NOT EXISTS (SELECT 1 FROM file_hidden h WHERE h.user_id = a.user_id AND h.att_id = a.att_id)
					AND NOT EXISTS (SELECT 1 FROM drive_backup b WHERE b.user_id = a.user_id AND b.source = 'email' AND b.att_id = a.att_id AND b.status = 1))
				+
				(SELECT COUNT(*) FROM user_file f
					WHERE f.user_id = ? AND f.is_del = 0
					AND NOT EXISTS (SELECT 1 FROM drive_backup b WHERE b.user_id = f.user_id AND b.source = 'upload' AND b.file_id = f.file_id AND b.status = 1))
			) AS total
		`).bind(userId, userId).first();
		return Number(row?.total || 0);
	},

	async status(c, userId) {
		const cfg = config(c);
		const row = await this.account(c, userId);
		return {
			configured: cfg.configured,
			connected: !!row && Number(row.status) === 1 && !!row.refresh_token,
			email: row?.email || '',
			folderId: row?.folder_id || '',
			lastError: row?.last_error || '',
			stats: await this.stats(c, userId),
			remaining: await this.remainingCount(c, userId)
		};
	},

	async authUrl(c, userId) {
		const cfg = config(c);
		if (!cfg.configured) {
			throw new BizError('未配置 Google OAuth（google_client_id / google_client_secret / google_callback_url）', 400);
		}
		const nonce = crypto.randomUUID().replace(/-/g, '');
		await c.env.kv.put(STATE_PREFIX + nonce, String(userId), { expirationTtl: STATE_TTL });
		const url = buildDriveAuthUrl({
			clientId: cfg.clientId,
			redirectUri: cfg.redirectUri,
			state: 'drive:' + nonce
		});
		return { url };
	},

	// 增量授权回调：登录页把 code/state 交回来，这里换 refresh token 并加密落库
	async connect(c, userId, params = {}) {
		const cfg = config(c);
		if (!cfg.configured) throw new BizError('未配置 Google OAuth，无法连接 Google Drive', 400);

		const code = String(params.code || '');
		const state = String(params.state || '');
		if (!code || !state.startsWith('drive:')) throw new BizError('授权回调参数不完整', 400);

		const nonce = state.slice('drive:'.length);
		const owner = await c.env.kv.get(STATE_PREFIX + nonce);
		if (!owner || Number(owner) !== Number(userId)) {
			throw new BizError('授权状态已失效，请重新发起授权', 400);
		}
		await c.env.kv.delete(STATE_PREFIX + nonce);

		const tokenRes = await fetch(TOKEN_ENDPOINT, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				client_id: cfg.clientId,
				client_secret: cfg.clientSecret,
				code,
				redirect_uri: cfg.redirectUri,
				grant_type: 'authorization_code'
			}).toString(),
			signal: AbortSignal.timeout(15000)
		});
		const token = await tokenRes.json().catch(() => ({}));

		if (!token.access_token) {
			throw new BizError(`Google 授权失败：${token.error_description || token.error || 'unknown'}`, 400);
		}
		if (!hasDriveScope(token.scope)) {
			throw new BizError('未获得 Google Drive 权限，请重新授权并勾选备份权限', 400);
		}
		if (!token.refresh_token) {
			throw new BizError('未拿到 refresh token：请在 Google 授权页重新同意「离线访问」', 400);
		}

		let email = '';
		try {
			const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
				headers: { Authorization: 'Bearer ' + token.access_token },
				signal: AbortSignal.timeout(10000)
			});
			if (userRes.ok) {
				const user = await userRes.json();
				email = String(user?.email || '');
			}
		} catch (e) {
			// 拿不到邮箱不影响备份，只有展示层少一行信息
		}

		const encrypted = await encryptSecret(c, token.refresh_token);
		await c.env.db.prepare(`
			INSERT INTO drive_account (user_id, email, refresh_token, scope, folder_id, status, last_error, create_time, update_time)
			VALUES (?, ?, ?, ?, '', 1, '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
			ON CONFLICT(user_id) DO UPDATE SET
				email = excluded.email,
				refresh_token = excluded.refresh_token,
				scope = excluded.scope,
				-- 重新授权可能换了 Google 账号，旧目录 id 不能继续用
				folder_id = '',
				status = 1,
				last_error = '',
				update_time = CURRENT_TIMESTAMP
		`).bind(userId, email, encrypted, String(token.scope || '')).run();

		return { email, scope: String(token.scope || '') };
	},

	async accessToken(c, userId) {
		const cfg = config(c);
		if (!cfg.configured) throw new BizError('未配置 Google OAuth，无法使用 Google Drive 备份', 400);

		const row = await this.account(c, userId);
		if (!row || !row.refresh_token) throw new BizError('尚未连接 Google Drive', 400);
		if (Number(row.status) !== 1) throw new BizError('Google Drive 授权已失效，请重新连接', 401);

		const refreshToken = await decryptSecret(c, row.refresh_token).catch(() => '');
		if (!refreshToken) throw new BizError('Google Drive 凭据无法解密，请重新连接', 401);

		const tokenRes = await fetch(TOKEN_ENDPOINT, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				client_id: cfg.clientId,
				client_secret: cfg.clientSecret,
				refresh_token: refreshToken,
				grant_type: 'refresh_token'
			}).toString(),
			signal: AbortSignal.timeout(15000)
		});
		const token = await tokenRes.json().catch(() => ({}));

		if (!token.access_token) {
			if (token.error === 'invalid_grant' || tokenRes.status === 400) {
				await c.env.db.prepare(`
					UPDATE drive_account SET status = 0, last_error = ?, update_time = CURRENT_TIMESTAMP WHERE user_id = ?
				`).bind(String(token.error_description || token.error || 'invalid_grant').slice(0, 300), userId).run();
				throw new BizError('Google Drive 授权已失效，请重新连接', 401);
			}
			throw new BizError(`刷新 Google 授权失败：${token.error_description || token.error || tokenRes.status}`, 400);
		}
		return token.access_token;
	},

	async driveFetch(token, url, init = {}) {
		const res = await fetch(url, {
			...init,
			headers: {
				Authorization: 'Bearer ' + token,
				...(init.headers || {})
			},
			signal: init.signal || AbortSignal.timeout(20000)
		});
		const data = await res.json().catch(() => ({}));
		if (!res.ok) {
			const err = data?.error;
			const message = typeof err === 'string' ? err : (err?.message || `Google Drive 请求失败（${res.status}）`);
			throw new Error(message);
		}
		return data;
	},

	// 备份目录只创建一次，id 存在 drive_account 里复用
	async ensureFolder(c, userId, token) {
		const row = await this.account(c, userId);
		if (row?.folder_id) return row.folder_id;

		const q = `name = '${DRIVE_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
		const searchUrl = `${DRIVE_API}?${new URLSearchParams({
			q,
			spaces: 'drive',
			fields: 'files(id,name)',
			pageSize: '1'
		}).toString()}`;
		const found = await this.driveFetch(token, searchUrl, { method: 'GET' });

		let folderId = found?.files?.[0]?.id || '';
		if (!folderId) {
			const created = await this.driveFetch(token, `${DRIVE_API}?fields=id`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' })
			});
			folderId = created?.id || '';
		}
		if (!folderId) throw new BizError('创建 Google Drive 备份目录失败', 400);

		await c.env.db.prepare('UPDATE drive_account SET folder_id = ?, update_time = CURRENT_TIMESTAMP WHERE user_id = ?')
			.bind(folderId, userId).run();
		return folderId;
	},

	// 附件可能到 18MB，multipart 上传只适合 5MB 以内，统一走 resumable：
	// 先建会话拿 Location，再把整个字节体 PUT 上去（单次 PUT 也属于合法的 resumable 用法）
	async uploadFile(token, folderId, { filename, mimeType, bytes }) {
		const contentType = mimeType || 'application/octet-stream';
		const initRes = await fetch(`${DRIVE_UPLOAD_API}?uploadType=resumable&fields=id,name,size`, {
			method: 'POST',
			headers: {
				Authorization: 'Bearer ' + token,
				'Content-Type': 'application/json; charset=UTF-8',
				'X-Upload-Content-Type': contentType,
				'X-Upload-Content-Length': String(bytes.byteLength)
			},
			body: JSON.stringify({ name: filename, parents: [folderId] }),
			signal: AbortSignal.timeout(20000)
		});

		if (!initRes.ok) {
			const data = await initRes.json().catch(() => ({}));
			throw new Error(this.errorMessage(data, initRes.status));
		}

		const session = initRes.headers.get('Location');
		if (!session) throw new Error('Google Drive 未返回上传会话地址');

		const putRes = await fetch(session, {
			method: 'PUT',
			headers: {
				'Content-Type': contentType,
				'Content-Length': String(bytes.byteLength)
			},
			body: bytes,
			signal: AbortSignal.timeout(60000)
		});
		const data = await putRes.json().catch(() => ({}));
		if (!putRes.ok || !data?.id) {
			throw new Error(this.errorMessage(data, putRes.status));
		}
		return data.id;
	},

	errorMessage(data, status) {
		const err = data?.error;
		const message = typeof err === 'string' ? err : (err?.message || '');
		return message || `Google Drive 请求失败（${status}）`;
	},

	async resolveSourceRow(c, userId, item) {
		if (item.source === 'email') {
			return c.env.db.prepare(`
				SELECT att_id AS id, key, filename, mime_type AS mimeType, size
				FROM attachments WHERE att_id = ? AND user_id = ? AND type = 0
			`).bind(item.attId, userId).first();
		}
		return c.env.db.prepare(`
			SELECT file_id AS id, key, filename, mime_type AS mimeType, size
			FROM user_file WHERE file_id = ? AND user_id = ? AND is_del = 0
		`).bind(item.fileId, userId).first();
	},

	async findBackup(c, userId, item) {
		return c.env.db.prepare(`
			SELECT * FROM drive_backup WHERE user_id = ? AND source = ? AND ${itemColumn(item)} = ?
		`).bind(userId, item.source, itemId(item)).first();
	},

	async upsertBackup(c, userId, item, fields) {
		const existing = await this.findBackup(c, userId, item);
		if (existing) {
			await c.env.db.prepare(`
				UPDATE drive_backup SET
					key = ?, filename = ?, size = ?, drive_file_id = ?, status = ?, attempts = attempts + 1, error = ?, update_time = CURRENT_TIMESTAMP
				WHERE backup_id = ?
			`).bind(
				fields.key || existing.key,
				fields.filename ?? existing.filename,
				fields.size ?? existing.size,
				fields.driveFileId ?? existing.drive_file_id,
				fields.status ?? existing.status,
				String(fields.error || '').slice(0, 300),
				existing.backup_id
			).run();
			return;
		}
		await c.env.db.prepare(`
			INSERT INTO drive_backup (user_id, source, att_id, file_id, key, filename, size, drive_file_id, status, attempts, error, create_time, update_time)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
		`).bind(
			userId,
			item.source,
			item.attId,
			item.fileId,
			fields.key || '',
			fields.filename || '',
			Number(fields.size || 0),
			fields.driveFileId || '',
			Number(fields.status || 0),
			String(fields.error || '').slice(0, 300)
		).run();
	},

	async backupOne(c, userId, item, token, folderId) {
		const existing = await this.findBackup(c, userId, item);
		if (existing && Number(existing.status) === 1) {
			return { ok: true, skipped: true, source: item.source, id: itemId(item), filename: existing.filename };
		}

		const row = await this.resolveSourceRow(c, userId, item);
		if (!row) {
			await this.upsertBackup(c, userId, item, { status: 2, error: '源文件不存在或已从文件柜移除' });
			return { ok: false, source: item.source, id: itemId(item), message: '源文件不存在或已从文件柜移除' };
		}

		await this.upsertBackup(c, userId, item, { key: row.key, filename: row.filename, size: row.size, status: 0 });

		try {
			const obj = await r2Service.getObj(c, row.key);
			if (!obj) throw new Error('云端对象不存在（可能已被清理）');
			const bytes = await obj.arrayBuffer();
			const filename = String(row.filename || '').trim() || String(row.key || '').split('/').pop() || `attachment-${itemId(item)}`;
			const driveFileId = await this.uploadFile(token, folderId, {
				filename,
				mimeType: row.mimeType || 'application/octet-stream',
				bytes
			});
			await this.upsertBackup(c, userId, item, {
				key: row.key,
				filename,
				size: bytes.byteLength,
				driveFileId,
				status: 1,
				error: ''
			});
			return { ok: true, source: item.source, id: itemId(item), filename, size: bytes.byteLength };
		} catch (e) {
			const message = String(e?.message || e).slice(0, 300);
			await this.upsertBackup(c, userId, item, {
				key: row.key,
				filename: row.filename,
				size: row.size,
				status: 2,
				error: message
			});
			return { ok: false, source: item.source, id: itemId(item), message };
		}
	},

	async backup(c, userId, items) {
		const list = normalizeBackupItems(items);
		if (!list.length) throw new BizError('请选择要备份的文件', 400);

		const cfg = config(c);
		if (!cfg.configured) throw new BizError('未配置 Google OAuth，无法使用 Google Drive 备份', 400);

		const token = await this.accessToken(c, userId);
		const folderId = await this.ensureFolder(c, userId, token);

		const results = [];
		for (const item of list) {
			try {
				results.push(await this.backupOne(c, userId, item, token, folderId));
			} catch (e) {
				results.push({ ok: false, source: item.source, id: itemId(item), message: String(e?.message || e).slice(0, 300) });
			}
		}

		return { results, stats: await this.stats(c, userId), remaining: await this.remainingCount(c, userId) };
	},

	// 老附件按创建时间从旧到新备份；只取从未成功备份过的，避免重复上传
	async candidates(c, userId, { source, olderThanDays, limit }) {
		const dayParam = `-${olderThanDays} days`;
		const parts = [];
		const binds = [];

		if (source !== 'upload') {
			parts.push(`
				SELECT 'email' AS source, a.att_id AS id, a.create_time AS createTime
				FROM attachments a
				WHERE a.user_id = ? AND a.type = 0
					AND NOT EXISTS (SELECT 1 FROM file_hidden h WHERE h.user_id = a.user_id AND h.att_id = a.att_id)
					AND NOT EXISTS (SELECT 1 FROM drive_backup b WHERE b.user_id = a.user_id AND b.source = 'email' AND b.att_id = a.att_id AND b.status = 1)
					AND (? = 0 OR a.create_time < datetime('now', ?))
			`);
			binds.push(userId, olderThanDays, dayParam);
		}
		if (source !== 'email') {
			parts.push(`
				SELECT 'upload' AS source, f.file_id AS id, f.create_time AS createTime
				FROM user_file f
				WHERE f.user_id = ? AND f.is_del = 0
					AND NOT EXISTS (SELECT 1 FROM drive_backup b WHERE b.user_id = f.user_id AND b.source = 'upload' AND b.file_id = f.file_id AND b.status = 1)
					AND (? = 0 OR f.create_time < datetime('now', ?))
			`);
			binds.push(userId, olderThanDays, dayParam);
		}

		const sql = `${parts.join(' UNION ALL ')} ORDER BY createTime ASC, id ASC LIMIT ?`;
		binds.push(limit);
		const { results } = await c.env.db.prepare(sql).bind(...binds).all();
		return results || [];
	},

	async backupOld(c, userId, params) {
		const opts = normalizeBackupOptions(params);
		const rows = await this.candidates(c, userId, opts);
		if (!rows.length) {
			return { results: [], processed: 0, stats: await this.stats(c, userId), remaining: await this.remainingCount(c, userId) };
		}
		const items = rows.map(row => ({
			source: row.source,
			attId: row.source === 'email' ? row.id : 0,
			fileId: row.source === 'upload' ? row.id : 0
		}));
		const data = await this.backup(c, userId, items);
		return { ...data, processed: data.results.filter(item => item.ok).length };
	},

	async retryFailed(c, userId, limit = 5) {
		const size = Math.min(5, Math.max(1, Math.floor(Number(limit) || 5)));
		const { results } = await c.env.db.prepare(`
			SELECT source, att_id AS attId, file_id AS fileId
			FROM drive_backup WHERE user_id = ? AND status = 2
			ORDER BY backup_id ASC LIMIT ?
		`).bind(userId, size).all();
		const items = results || [];
		if (!items.length) {
			return { results: [], processed: 0, stats: await this.stats(c, userId), remaining: await this.remainingCount(c, userId) };
		}
		const data = await this.backup(c, userId, items);
		return { ...data, processed: data.results.filter(item => item.ok).length };
	},

	async disconnect(c, userId) {
		await c.env.db.prepare('DELETE FROM drive_account WHERE user_id = ?').bind(userId).run();
		return { ok: true };
	}
};

export default driveService;
