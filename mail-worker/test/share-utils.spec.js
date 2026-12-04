import { describe, expect, it } from 'vitest';
import {
	generateShareToken,
	generatePickupCode,
	normalizePickupCode,
	isPickupCodeFormat,
	pickupFailureReason,
	isShareExpired,
	normalizeExpireDays,
	normalizeCountLimit,
	canServeViewFile,
	PICKUP_ALPHABET
} from '../src/utils/share-utils';

describe('分享取件码与链接', () => {
	it('取件码固定 8 位且只使用无歧义字符集', () => {
		for (let i = 0; i < 50; i++) {
			const code = generatePickupCode();
			expect(code).toHaveLength(8);
			expect([...code].every(ch => PICKUP_ALPHABET.includes(ch))).toBe(true);
		}
	});

	it('链接 token 足够长且每次不同', () => {
		const tokens = new Set();
		for (let i = 0; i < 100; i++) {
			const token = generateShareToken();
			expect(token).toHaveLength(32);
			tokens.add(token);
		}
		expect(tokens.size).toBe(100);
	});

	it('取件码输入会忽略大小写、空格与短横线', () => {
		expect(normalizePickupCode(' ab-cd 2345 ')).toBe('ABCD2345');
		expect(normalizePickupCode('a2b3c4d5')).toBe('A2B3C4D5');
	});

	it('取件码格式校验只接受 8 位无歧义字符', () => {
		expect(isPickupCodeFormat('A2B3C4D5')).toBe(true);
		expect(isPickupCodeFormat(' a2b3-c4d5 ')).toBe(true);
		expect(isPickupCodeFormat('A2B3C4D')).toBe(false);
		expect(isPickupCodeFormat('A2B3C4D56')).toBe(false);
		expect(isPickupCodeFormat('A2B3C4D0')).toBe(false);
		expect(isPickupCodeFormat('')).toBe(false);
	});
});

describe('取件状态映射', () => {
	const base = { status: 1, expireTime: null, viewLimit: 0, viewCount: 0, downloadLimit: 0, downloadCount: 0 };

	it('正常分享返回 null', () => {
		expect(pickupFailureReason(base)).toBeNull();
		expect(pickupFailureReason({ ...base, viewLimit: 5, viewCount: 1 })).toBeNull();
	});

	it('不存在或已撤销统一按 not_found 处理', () => {
		expect(pickupFailureReason(null)).toBe('not_found');
		expect(pickupFailureReason({ ...base, status: 0 })).toBe('not_found');
	});

	it('过期、查看用尽、下载用尽分别映射到独立原因', () => {
		const now = Date.parse('2026-12-02T00:00:00Z');
		expect(pickupFailureReason({ ...base, expireTime: '2026-12-01 00:00:00' }, now)).toBe('expired');
		expect(pickupFailureReason({ ...base, viewLimit: 1, viewCount: 1 })).toBe('view_exhausted');
		expect(pickupFailureReason({ ...base, downloadLimit: 2, downloadCount: 2 })).toBe('download_exhausted');
	});
});

describe('分享有效期', () => {
	it('无到期时间表示永久有效', () => {
		expect(isShareExpired(null)).toBe(false);
		expect(isShareExpired('')).toBe(false);
	});

	it('按 UTC 比较到期时间', () => {
		const now = Date.parse('2026-12-02T00:00:00Z');
		expect(isShareExpired('2026-12-01 23:59:59', now)).toBe(true);
		expect(isShareExpired('2026-12-02 00:00:01', now)).toBe(false);
	});

	it('有效期按天归一，0 表示永久并限制在一年内', () => {
		expect(normalizeExpireDays(0)).toBe(0);
		expect(normalizeExpireDays('')).toBe(0);
		expect(normalizeExpireDays(7)).toBe(7);
		expect(normalizeExpireDays(999)).toBe(365);
		expect(normalizeExpireDays(-1)).toBe(0);
	});
});

describe('分享次数上限', () => {
	it('0 或非法值表示不限', () => {
		expect(normalizeCountLimit(0)).toBe(0);
		expect(normalizeCountLimit('')).toBe(0);
		expect(normalizeCountLimit(-3)).toBe(0);
		expect(normalizeCountLimit('abc')).toBe(0);
	});

	it('正整数按次数保留，并限制最大值', () => {
		expect(normalizeCountLimit(1)).toBe(1);
		expect(normalizeCountLimit('5')).toBe(5);
		expect(normalizeCountLimit(2.9)).toBe(2);
		expect(normalizeCountLimit(2000000)).toBe(1000000);
	});
});

describe('分享子资源访问判定', () => {
	const base = { status: 1, expireTime: null, viewLimit: 0, viewCount: 0, downloadLimit: 0, downloadCount: 0 };

	it('未用满次数时正常放行', () => {
		expect(canServeViewFile({ ...base, viewLimit: 5, viewCount: 1 })).toBe(true);
	});

	it('不限次数时始终放行', () => {
		expect(canServeViewFile({ ...base, viewCount: 9999 })).toBe(true);
	});

	it('次数用满后只放行本次扣减会话（vs 与 viewCount 一致）', () => {
		const row = { ...base, viewLimit: 2, viewCount: 2 };
		expect(canServeViewFile({ ...row, vs: 2 })).toBe(true);
		expect(canServeViewFile({ ...row, vs: 1 })).toBe(false);
		expect(canServeViewFile({ ...row, vs: undefined })).toBe(false);
	});

	it('已撤销或已过期一律拒绝', () => {
		expect(canServeViewFile({ ...base, status: 0 })).toBe(false);
		expect(canServeViewFile({ ...base, expireTime: '2020-01-01 00:00:00' })).toBe(false);
	});

	it('下载次数用满会让整个分享失效', () => {
		expect(canServeViewFile({ ...base, downloadLimit: 1, downloadCount: 1 })).toBe(false);
	});
});
