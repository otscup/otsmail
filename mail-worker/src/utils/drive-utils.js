/**
 * Google Drive 备份的纯函数工具：授权 URL、请求体拼装、参数归一化与提示文案。
 * 不依赖 Worker 运行时，便于单测。
 */

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DRIVE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const DRIVE_FOLDER_NAME = 'otsmail-backup';
export const MAX_BACKUP_ITEMS = 5;
export const MAX_BACKUP_LIMIT = 5;

// 一批最多 5 个：每个都要从 R2 读、再上传 Drive，同步串行避免超出 Worker 时长
export function normalizeBackupItems(items) {
	if (!Array.isArray(items)) return [];
	const seen = new Set();
	const list = [];
	for (const item of items) {
		const source = item?.source === 'upload' ? 'upload' : 'email';
		const attId = source === 'email' ? Number(item?.attId) : 0;
		const fileId = source === 'upload' ? Number(item?.fileId) : 0;
		if (source === 'email' && (!Number.isInteger(attId) || attId <= 0)) continue;
		if (source === 'upload' && (!Number.isInteger(fileId) || fileId <= 0)) continue;
		const key = source === 'email' ? `email:${attId}` : `upload:${fileId}`;
		if (seen.has(key)) continue;
		seen.add(key);
		list.push({ source, attId, fileId });
		if (list.length >= MAX_BACKUP_ITEMS) break;
	}
	return list;
}

export function normalizeBackupOptions(params = {}) {
	const days = Number(params.olderThanDays);
	const limit = Number(params.limit);
	return {
		source: ['email', 'upload'].includes(params.source) ? params.source : '',
		olderThanDays: Number.isFinite(days) ? Math.min(3650, Math.max(0, Math.floor(days))) : 30,
		limit: Number.isFinite(limit) ? Math.min(MAX_BACKUP_LIMIT, Math.max(1, Math.floor(limit))) : MAX_BACKUP_ITEMS
	};
}

export function buildDriveAuthUrl({ clientId, redirectUri, state, loginHint }) {
	const params = new URLSearchParams({
		client_id: String(clientId || ''),
		redirect_uri: String(redirectUri || ''),
		response_type: 'code',
		scope: `openid email profile ${DRIVE_SCOPE}`,
		access_type: 'offline',
		// 没有 prompt=consent 时 Google 对已授权过的账号可能不返回 refresh_token
		prompt: 'consent',
		include_granted_scopes: 'true',
		state: String(state || '')
	});
	if (loginHint) params.set('login_hint', String(loginHint));
	return `${DRIVE_AUTH_ENDPOINT}?${params.toString()}`;
}

// Google 授权结果里的 scope 是空格分隔；drive 全量授权也视为覆盖 drive.file
export function hasDriveScope(scope) {
	const list = String(scope || '').split(/\s+/).filter(Boolean);
	return list.includes(DRIVE_SCOPE) || list.includes('https://www.googleapis.com/auth/drive');
}

// 原文件被其他邮件附件/文件柜条目共用时的拒绝文案；数量来自跨用户引用统计
export function referenceConflictMessage({ attRefs = 0, fileRefs = 0 } = {}) {
	const parts = [];
	if (attRefs > 0) parts.push(`${attRefs} 个邮件附件`);
	if (fileRefs > 0) parts.push(`${fileRefs} 个文件柜文件`);
	return `相同内容仍被 ${parts.join('、')}引用，删除原文件会让这些位置也打不开，已拒绝。可取消勾选，只从文件柜移除。`;
}
