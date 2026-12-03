import { describe, expect, it } from 'vitest';
import {
	DRIVE_SCOPE,
	buildDriveAuthUrl,
	hasDriveScope,
	normalizeBackupItems,
	normalizeBackupOptions,
	referenceConflictMessage
} from '../src/utils/drive-utils';

describe('Drive 备份条目归一化', () => {
	it('过滤非法 id、去重并限制单批数量', () => {
		const list = normalizeBackupItems([
			{ source: 'email', attId: 3 },
			{ source: 'email', attId: 3 },
			{ source: 'email', attId: 0 },
			{ source: 'upload', fileId: 7 },
			{ source: 'upload', fileId: -1 },
			{ source: 'email', attId: 4 },
			{ source: 'upload', fileId: 8 },
			{ source: 'email', attId: 5 },
			{ source: 'email', attId: 6 },
			{ source: 'email', attId: 9 }
		]);
		expect(list).toHaveLength(5);
		expect(list[0]).toEqual({ source: 'email', attId: 3, fileId: 0 });
		expect(list[1]).toEqual({ source: 'upload', attId: 0, fileId: 7 });
	});

	it('非数组返回空列表', () => {
		expect(normalizeBackupItems(null)).toEqual([]);
		expect(normalizeBackupItems(undefined)).toEqual([]);
	});
});

describe('Drive 备份参数归一化', () => {
	it('默认只备份 30 天前的文件，最多 5 个', () => {
		expect(normalizeBackupOptions({})).toEqual({ source: '', olderThanDays: 30, limit: 5 });
	});

	it('天数与数量会被裁剪到合法范围', () => {
		expect(normalizeBackupOptions({ olderThanDays: -5, limit: 999 })).toMatchObject({ olderThanDays: 0, limit: 5 });
		expect(normalizeBackupOptions({ olderThanDays: 99999, limit: 0 })).toMatchObject({ olderThanDays: 3650, limit: 1 });
	});
});

describe('Drive 授权 URL', () => {
	it('包含离线授权与 drive.file 权限', () => {
		const url = new URL(buildDriveAuthUrl({
			clientId: 'client-1',
			redirectUri: 'https://mail.example.com/',
			state: 'drive:abc'
		}));
		expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
		expect(url.searchParams.get('access_type')).toBe('offline');
		expect(url.searchParams.get('prompt')).toBe('consent');
		expect(url.searchParams.get('state')).toBe('drive:abc');
		expect(url.searchParams.get('scope')).toContain(DRIVE_SCOPE);
	});

	it('只认 drive.file 或全量 drive 授权', () => {
		expect(hasDriveScope(`openid email ${DRIVE_SCOPE}`)).toBe(true);
		expect(hasDriveScope('https://www.googleapis.com/auth/drive')).toBe(true);
		expect(hasDriveScope('openid email profile')).toBe(false);
	});
});

describe('原文件引用冲突文案', () => {
	it('分别列出邮件附件与文件柜引用数量', () => {
		expect(referenceConflictMessage({ attRefs: 2, fileRefs: 1 }))
			.toBe('相同内容仍被 2 个邮件附件、1 个文件柜文件引用，删除原文件会让这些位置也打不开，已拒绝。可取消勾选，只从文件柜移除。');
		expect(referenceConflictMessage({ attRefs: 0, fileRefs: 1 })).toContain('1 个文件柜文件');
	});
});
