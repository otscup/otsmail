// 分享相关纯函数：随机 token / 取件码、过期判断、取件码归一化。
// 单独拆出来便于单测，也避免 service 文件里混入可被注入的随机算法。

// 去掉 0/O/1/I 等易混淆字符，取件码长度 8，32^8 ≈ 40 bit，配合失败限流足够抗枚举
export const PICKUP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function randomString(length, alphabet) {
	const chars = String(alphabet || '');
	if (!chars || length <= 0) return '';
	// 拒绝采样，避免 256 % alphabet.length 带来的取模偏置
	const limit = 256 - (256 % chars.length);
	const buf = new Uint8Array(Math.max(16, length * 2));
	let out = '';
	while (out.length < length) {
		crypto.getRandomValues(buf);
		for (let i = 0; i < buf.length && out.length < length; i++) {
			if (buf[i] < limit) out += chars.charAt(buf[i] % chars.length);
		}
	}
	return out;
}

export function generateShareToken() {
	return randomString(32, TOKEN_ALPHABET);
}

export function generatePickupCode() {
	return randomString(8, PICKUP_ALPHABET);
}

// 用户输入可能带空格、短横线、小写；统一成大写字形再比对
export function normalizePickupCode(input) {
	return String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
}

// 取件码格式校验：8 位且全部来自生成时使用的字母表。
// 前端提交前先挡掉明显不合法的输入，避免把无效请求打到限流桶里。
export function isPickupCodeFormat(input) {
	const code = normalizePickupCode(input);
	if (code.length !== 8) return false;
	for (const ch of code) {
		if (!PICKUP_ALPHABET.includes(ch)) return false;
	}
	return true;
}

// DB 里存的是 UTC 的 'YYYY-MM-DD HH:mm:ss'，与 CURRENT_TIMESTAMP 同口径
export function isShareExpired(expireTime, now = Date.now()) {
	if (!expireTime) return false;
	const ts = Date.parse(String(expireTime).replace(' ', 'T') + 'Z');
	if (!Number.isFinite(ts)) return true;
	return ts <= now;
}

// 分享有效期：0 表示永久，其余按天；上限一年，避免出现超长期不可撤销链接
export function normalizeExpireDays(value) {
	const days = Math.floor(Number(value));
	if (!Number.isFinite(days) || days <= 0) return 0;
	return Math.min(days, 365);
}

// 次数上限：0 表示不限，其余至少 1 次；上限 100 万，避免误填导致不可用
export function normalizeCountLimit(value) {
	const count = Math.floor(Number(value));
	if (!Number.isFinite(count) || count <= 0) return 0;
	return Math.min(count, 1000000);
}

// 取件码查到的分享为什么不可用：null 表示可用。
// 状态映射与页面/接口共用，单测直接覆盖，避免两处提示口径漂移。
export function pickupFailureReason(row, now = Date.now()) {
	if (!row || Number(row.status) !== 1) return 'not_found';
	if (isShareExpired(row.expireTime, now)) return 'expired';
	const viewLimit = Number(row.viewLimit || 0);
	if (viewLimit > 0 && Number(row.viewCount || 0) >= viewLimit) return 'view_exhausted';
	const downloadLimit = Number(row.downloadLimit || 0);
	if (downloadLimit > 0 && Number(row.downloadCount || 0) >= downloadLimit) return 'download_exhausted';
	return null;
}

/**
 * 分享子资源（scope='v'）是否还能返回。
 *
 * 页面先原子扣减查看次数，再渲染出带签名和 vs（扣减后的 view_count 快照）的附件地址；
 * 子资源随后加载。次数用满后，只放行 vs 与当前 view_count 完全一致的请求——
 * 也就是"扣掉最后一次查看的那次渲染"产生的地址，其它旧地址一律失效。
 * 下载次数耗尽会让整个分享失效，这里一并拦截。
 */
export function canServeViewFile(row = {}, now = Date.now()) {
	if (Number(row.status) !== 1) return false;
	if (isShareExpired(row.expireTime, now)) return false;
	const downloadLimit = Number(row.downloadLimit || 0);
	if (downloadLimit > 0 && Number(row.downloadCount || 0) >= downloadLimit) return false;
	const viewLimit = Number(row.viewLimit || 0);
	if (viewLimit > 0 && Number(row.viewCount || 0) >= viewLimit) {
		return Number(row.vs) === Number(row.viewCount);
	}
	return true;
}
