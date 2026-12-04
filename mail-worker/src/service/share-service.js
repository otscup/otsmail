import orm from '../entity/orm';
import { share, userFile } from '../entity/share';
import { att } from '../entity/att';
import email from '../entity/email';
import { and, desc, eq, isNull } from 'drizzle-orm';
import BizError from '../error/biz-error';
import dayjs from 'dayjs';
import r2Service from './r2-service';
import cryptoUtils from '../utils/crypto-utils';
import { sanitizeEmailHtml } from '../utils/html-sanitize';
import proxyService from './proxy-service';
import {
	generateShareToken,
	generatePickupCode,
	normalizePickupCode,
	isPickupCodeFormat,
	isShareExpired,
	pickupFailureReason,
	normalizeExpireDays,
	normalizeCountLimit,
	canServeViewFile
} from '../utils/share-utils';

const SHARE_KIND = { EMAIL: 0, ATT: 1, FILE: 2 };
const SHARE_STATUS = { ON: 1, OFF: 0 };

const encoder = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
	.replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

function secret(c) {
	return c.env.jwt_secret || '';
}

async function signData(c, data) {
	const key = await crypto.subtle.importKey('raw', encoder.encode(secret(c)),
		{ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	return b64url(await crypto.subtle.sign('HMAC', key, encoder.encode(data)));
}

async function verifyData(c, data, sig) {
	if (!sig || !secret(c)) return false;
	const key = await crypto.subtle.importKey('raw', encoder.encode(secret(c)),
		{ name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
	try {
		let encoded = String(sig).replace(/-/g, '+').replace(/_/g, '/');
		while (encoded.length % 4) encoded += '=';
		const bytes = Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
		return await crypto.subtle.verify('HMAC', key, bytes, encoder.encode(data));
	} catch {
		return false;
	}
}

function clientIp(c) {
	return c.req.header('cf-connecting-ip')
		|| c.req.header('x-forwarded-for')?.split(',')[0]?.trim()
		|| 'unknown';
}

function origin(c) {
	return new URL(c.req.url).origin;
}

function sqlTime(ms = Date.now()) {
	return dayjs(ms).utc().format('YYYY-MM-DD HH:mm:ss');
}

// 分享加固依赖的幂等表；缺失时 fail-closed，不允许静默降级为"不限流、nonce 可重放"
const SHARE_HARDENING_TABLES = ['share_rate', 'share_unlock_nonce'];

export function isMissingShareHardeningTable(e) {
	return /no such table:\s*(share_rate|share_unlock_nonce|task_lease)/i.test(String(e?.message || e));
}

function shareMigrationError() {
	return new BizError(
		'数据库尚未执行分享加固迁移（migrations/2026-12-03-01-share-hardening.sql），请先确认后执行',
		503
	);
}

async function hardeningTablesReady(c) {
	try {
		const { results = [] } = await c.env.db.prepare(
			`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('share_rate','share_unlock_nonce')`
		).all();
		const names = new Set((results || []).map(row => String(row.name)));
		return SHARE_HARDENING_TABLES.every(name => names.has(name));
	} catch {
		return false;
	}
}

// 入口校验：缺表时抛 503，供页面/接口统一处理
export async function assertShareHardeningTables(c) {
	if (!(await hardeningTablesReady(c))) throw shareMigrationError();
}

async function rateRead(c, key) {
	try {
		const row = await c.env.db.prepare(
			'SELECT count FROM share_rate WHERE rate_key = ? AND expire_at > datetime(\'now\')'
		).bind(key).first();
		return Number(row?.count || 0);
	} catch (e) {
		if (isMissingShareHardeningTable(e)) throw shareMigrationError();
		return 0;
	}
}

// 单条 UPSERT 原子自增：窗口过期时重置为 1，并发请求不会丢计数
async function rateBump(c, key, ttl) {
	try {
		const expireAt = sqlTime(Date.now() + ttl * 1000);
		await c.env.db.prepare(`
			INSERT INTO share_rate (rate_key, count, expire_at) VALUES (?, 1, ?)
			ON CONFLICT(rate_key) DO UPDATE SET
				count = CASE WHEN share_rate.expire_at <= datetime('now') THEN 1 ELSE share_rate.count + 1 END,
				expire_at = CASE WHEN share_rate.expire_at <= datetime('now') THEN excluded.expire_at ELSE share_rate.expire_at END
		`).bind(key, expireAt).run();
		// 小概率顺手清理过期桶，避免表无限增长
		if (Math.random() < 0.02) {
			await c.env.db.prepare('DELETE FROM share_rate WHERE expire_at <= datetime(\'now\')').run();
		}
	} catch (e) {
		// 缺表时不能静默放行限流；其它临时故障不阻断正常分享访问
		if (isMissingShareHardeningTable(e)) throw shareMigrationError();
	}
}

async function rateClear(c, key) {
	try {
		await c.env.db.prepare('DELETE FROM share_rate WHERE rate_key = ?').bind(key).run();
	} catch {}
}

function timingSafeEqual(a, b) {
	const left = String(a ?? '');
	const right = String(b ?? '');
	if (left.length !== right.length) return false;
	let diff = 0;
	for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
	return diff === 0;
}

function escapeHtml(value) {
	return String(value ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function safeFilename(filename) {
	return String(filename || 'attachment').replace(/["\\\r\n]/g, '_');
}

function unsafeInline(filename, mime) {
	const ext = String(filename || '').split('.').pop().toLowerCase();
	return ['html', 'htm', 'xhtml', 'svg', 'svgz', 'xml'].includes(ext)
		|| /^(text\/html|application\/xhtml\+xml|image\/svg\+xml)/i.test(mime || '');
}

function formatBytes(bytes) {
	const n = Number(bytes) || 0;
	if (n <= 0) return '0 B';
	const units = ['B', 'KB', 'MB', 'GB'];
	const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
	return `${(n / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

function htmlResponse(body, status = 200, extraHeaders = {}) {
	return new Response(body, {
		status,
		headers: {
			'Content-Type': 'text/html; charset=utf-8',
			'Cache-Control': 'no-store',
			'Referrer-Policy': 'no-referrer',
			'X-Content-Type-Options': 'nosniff',
			'X-Frame-Options': 'DENY',
			'X-Robots-Tag': 'noindex, nofollow',
			'Content-Security-Policy': "default-src 'none'; img-src 'self' https: http: data:; style-src 'unsafe-inline'; font-src https: data:; frame-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
			...extraHeaders
		}
	});
}

const PAGE_STYLE = `
	*{box-sizing:border-box}
	body{margin:0;background:#f6f7f9;color:#1c1f23;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
	.wrap{max-width:860px;margin:0 auto;padding:24px 16px 60px}
	.card{background:#fff;border:1px solid #e7e9ee;border-radius:14px;box-shadow:0 2px 14px rgba(20,30,50,.05);overflow:hidden}
	.head{padding:20px 22px;border-bottom:1px solid #eef0f4}
	.head h1{margin:0 0 6px;font-size:19px;line-height:1.35;word-break:break-word}
	.meta{color:#6b7280;font-size:12px;display:flex;flex-wrap:wrap;gap:6px 16px}
	.body{padding:18px 22px;overflow-x:auto;overflow-wrap:anywhere}
	.body img{max-width:100%;height:auto}
	/* 不加 !important：让邮件自带的 max-width（例如 max-width:600px）继续生效，
	   只给“没有上限”的固定宽元素兜一个容器上限 */
	.body table{max-width:100%}
	.body [data-ots-wide]{max-width:100%}
	.body td,.body th{max-width:100%;box-sizing:border-box}
	@media (max-width:899px){
		/* 窄屏：写死宽度的版面改成自适应，避免被 .card 的 overflow:hidden 裁掉 */
		.body [data-ots-wide]{width:auto!important;max-width:100%}
		/* 恢复正常居中：宽度已夹到容器内，不会再造成桌面那种整块右移 */
		.body table[data-ots-center],.body div[data-ots-center]{margin-left:auto!important;margin-right:auto!important}
		.body td[data-ots-center] > table{margin-left:auto!important;margin-right:auto!important}
	}
	.att-list{padding:0 22px 20px}
	.att-list h2{font-size:13px;color:#6b7280;margin:8px 0 10px;font-weight:600}
	.att-item{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid #eceef3;border-radius:10px;margin-bottom:8px}
	.att-item .name{flex:1;min-width:0;word-break:break-all}
	.att-item .size{color:#8a919c;font-size:12px;white-space:nowrap}
	.att-item a{color:#0e70df;text-decoration:none;white-space:nowrap}
	.att-item a + a{margin-left:10px}
	.muted{color:#98a0ab;font-size:12px}
	.gate{max-width:420px;margin:12vh auto 0}
	.gate .card{padding:24px}
	.gate h1{font-size:18px;margin:0 0 8px}
	.gate p{color:#6b7280;margin:0 0 18px}
	.gate label{display:block;font-size:12px;color:#6b7280;margin:12px 0 6px}
	.gate input{width:100%;height:42px;padding:0 12px;border:1px solid #d9dde5;border-radius:10px;font-size:15px;outline:none}
	.gate input:focus{border-color:#0e70df;box-shadow:0 0 0 3px rgba(14,112,223,.12)}
	.gate button{width:100%;height:42px;margin-top:18px;border:0;border-radius:10px;background:#0e70df;color:#fff;font-size:14px;font-weight:600;cursor:pointer}
	.error{background:#fff4f4;border:1px solid #ffd9d9;color:#b42318;border-radius:8px;padding:9px 12px;font-size:13px;margin-bottom:12px}
	.notice{background:#f2f7ff;border:1px solid #d8e7ff;color:#24518c;border-radius:8px;padding:9px 12px;font-size:12px;margin-bottom:12px}
	.brand{text-align:center;color:#9aa1ad;font-size:12px;margin-top:18px}
	.preview{width:100%;min-height:70vh;border:0;border-radius:8px;background:#fff}
	.preview-img{display:block;max-width:100%;margin:0 auto}
	.button{display:inline-block;padding:9px 14px;border-radius:9px;background:#0e70df;color:#fff!important;text-decoration:none;font-size:13px;font-weight:600}
	.button + .button{margin-left:8px}
`;

function pageDocument(title, body, head = '') {
	return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${escapeHtml(title)}</title>
<style>${PAGE_STYLE}</style>
${head}
</head>
<body>${body}</body>
</html>`;
}

async function loadShare(c, token) {
	if (!token) return null;
	const row = await orm(c).select().from(share).where(eq(share.token, String(token))).get();
	if (!row || Number(row.status) !== SHARE_STATUS.ON || isShareExpired(row.expireTime)) return null;
	return row;
}

// 每次访问都重新校验资源归属，源邮件/附件/文件被删或转移后分享立即失效
async function loadTarget(c, row) {
	if (Number(row.kind) === SHARE_KIND.EMAIL) {
		const emailRow = await orm(c).select().from(email).where(and(
			eq(email.emailId, Number(row.emailId)),
			eq(email.userId, Number(row.userId))
		)).get();
		return emailRow ? { kind: 'email', emailRow } : null;
	}
	if (Number(row.kind) === SHARE_KIND.ATT) {
		const attRow = await orm(c).select().from(att).where(and(
			eq(att.attId, Number(row.attId)),
			eq(att.userId, Number(row.userId))
		)).get();
		return attRow ? { kind: 'att', attRow } : null;
	}
	if (Number(row.kind) === SHARE_KIND.FILE) {
		const fileRow = await orm(c).select().from(userFile).where(and(
			eq(userFile.fileId, Number(row.fileId)),
			eq(userFile.userId, Number(row.userId)),
			eq(userFile.isDel, 0)
		)).get();
		return fileRow ? { kind: 'file', fileRow } : null;
	}
	return null;
}

function randomNonce() {
	const buf = new Uint8Array(16);
	crypto.getRandomValues(buf);
	return Array.from(buf, b => b.toString(16).padStart(2, '0')).join('');
}

function unlockPayload(shareId, nonce, exp) {
	return `unlock|${shareId}|${nonce}|${exp}`;
}

// 密码验证通过后签发的入口凭证：与普通入口同样的 nonce 一次性消费，
// 只是多一个"密码已验证"的声明，避免在取件页输完密码到详情页再输一遍。
function unlockPasswordPayload(shareId, nonce, exp) {
	return `unlock-pw|${shareId}|${nonce}|${exp}`;
}

async function makeUnlockSig(c, shareId, ttl = 600, options = {}) {
	const exp = Math.floor(Date.now() / 1000) + ttl;
	// 一次性 nonce：签名本身只能证明"曾经验证过取件码"，真正放行时要原子消费掉
	const nonce = randomNonce();
	const payload = options.password
		? unlockPasswordPayload(shareId, nonce, exp)
		: unlockPayload(shareId, nonce, exp);
	const sig = await signData(c, payload);
	try {
		await c.env.db.prepare(
			'INSERT INTO share_unlock_nonce (nonce, share_id, expire_at) VALUES (?, ?, ?)'
		).bind(nonce, Number(shareId), sqlTime(exp * 1000)).run();
	} catch (e) {
		if (isMissingShareHardeningTable(e)) throw shareMigrationError();
		console.warn('share unlock nonce unavailable', { message: e?.message });
	}
	return { exp, sig, nonce };
}

async function checkUnlockSig(c, shareId, exp, sig, nonce) {
	if (!exp || !sig || !nonce) return { valid: false, withPassword: false };
	const expNum = Number(exp);
	if (!Number.isFinite(expNum) || expNum < Math.floor(Date.now() / 1000)) {
		return { valid: false, withPassword: false };
	}
	if (await verifyData(c, unlockPasswordPayload(shareId, nonce, exp), sig)) {
		return { valid: true, withPassword: true };
	}
	if (await verifyData(c, unlockPayload(shareId, nonce, exp), sig)) {
		return { valid: true, withPassword: false };
	}
	return { valid: false, withPassword: false };
}

// 原子消费：DELETE 影响行数为 1 才算首次使用，重放拿不到行。
// 缺表时直接 503，不能返回 true 把未消费当作已消费（等于放行重放）。
async function consumeUnlockNonce(c, nonce) {
	if (!nonce) return false;
	try {
		const res = await c.env.db.prepare(
			'DELETE FROM share_unlock_nonce WHERE nonce = ? AND expire_at > datetime(\'now\')'
		).bind(String(nonce)).run();
		return Number(res?.meta?.changes ?? res?.changes ?? 0) > 0;
	} catch (e) {
		if (isMissingShareHardeningTable(e)) throw shareMigrationError();
		console.warn('share unlock nonce check failed', { message: e?.message });
		return true;
	}
}

// v 作用域的地址只服务于"扣掉最后一次查看"的那次渲染：15 分钟后失效，避免长期重放
const VIEW_URL_TTL = 900;
const DOWNLOAD_URL_TTL = 3600;

function fileSigPayload(shareId, kindKey, id, scope, vs, exp) {
	return `file|${shareId}|${kindKey}|${id}|${scope}|${vs}|${exp}`;
}

async function makeFileUrl(c, row, kindKey, id, scope) {
	const ttl = scope === 'v' ? VIEW_URL_TTL : DOWNLOAD_URL_TTL;
	const exp = Math.floor(Date.now() / 1000) + ttl;
	// 绑定本次扣减后的 view_count 快照，serveFile 用它与当前计数比对
	const vs = scope === 'v' ? Number(row.viewCount || 0) : 0;
	const sig = await signData(c, fileSigPayload(row.shareId, kindKey, id, scope, vs, exp));
	const params = new URLSearchParams({ exp: String(exp), sig });
	if (scope === 'v') params.set('vs', String(vs));
	if (scope === 'd') params.set('download', '1');
	return `/s/${encodeURIComponent(row.token)}/f/${kindKey}/${Number(id)}?${params.toString()}`;
}

async function checkFileSig(c, shareId, kindKey, id, scope, vs, exp, sig) {
	if (!exp || !sig) return false;
	const expNum = Number(exp);
	if (!Number.isFinite(expNum) || expNum < Math.floor(Date.now() / 1000)) return false;
	return verifyData(c, fileSigPayload(shareId, kindKey, id, scope, Number(vs) || 0, exp), sig);
}

function canDownload(row) {
	if (Number(row.allowDownload) !== 1) return false;
	const limit = Number(row.downloadLimit || 0);
	return !(limit > 0 && Number(row.downloadCount || 0) >= limit);
}

function isViewExhausted(row) {
	const limit = Number(row.viewLimit || 0);
	return limit > 0 && Number(row.viewCount || 0) >= limit;
}

function isDownloadExhausted(row) {
	const limit = Number(row.downloadLimit || 0);
	return limit > 0 && Number(row.downloadCount || 0) >= limit;
}

// 任一配置的次数用满后，分享整体失效：链接与取件码都不再能打开
function isShareExhausted(row) {
	return isViewExhausted(row) || isDownloadExhausted(row);
}

// 次数扣减必须是单条原子 UPDATE，并发下只有扣减成功（返回行）的请求能继续。
// RETURNING 带回扣减后的计数，作为本次渲染的 view session 快照。
async function tryConsumeView(c, row) {
	const updated = await c.env.db.prepare(`
		UPDATE share SET view_count = view_count + 1
		WHERE share_id = ? AND status = 1
			AND (expire_time IS NULL OR expire_time > datetime('now'))
			AND (view_limit = 0 OR view_count < view_limit)
		RETURNING view_count
	`).bind(row.shareId).first();
	return updated ? Number(updated.view_count) : null;
}

async function tryConsumeDownload(c, row) {
	const res = await c.env.db.prepare(`
		UPDATE share SET download_count = download_count + 1
		WHERE share_id = ? AND status = 1
			AND allow_download = 1
			AND (expire_time IS NULL OR expire_time > datetime('now'))
			AND (download_limit = 0 OR download_count < download_limit)
	`).bind(row.shareId).run();
	return Number(res?.meta?.changes ?? res?.changes ?? 0) > 0;
}

function exhaustedPage(row) {
	if (isViewExhausted(row)) {
		return errorPage('查看次数已用完，该分享已失效。', 410);
	}
	if (isDownloadExhausted(row)) {
		return errorPage('下载次数已用完，该分享已失效。', 410);
	}
	if (Number(row.status) !== SHARE_STATUS.ON) return errorPage('该分享已被取消。', 410);
	if (isShareExpired(row.expireTime)) return errorPage('该分享已过期。', 410);
	return errorPage('该分享当前不可访问。', 410);
}

// 扣减失败后重新读取计数，确保并发用满时也能给出准确提示
async function consumeViewOrPage(c, row) {
	const viewCount = await tryConsumeView(c, row);
	if (viewCount !== null) return { row: { ...row, viewCount } };
	const fresh = await orm(c).select().from(share).where(eq(share.shareId, row.shareId)).get();
	return { error: exhaustedPage(fresh || row) };
}

// 正文里只替换站内附件地址；远程图片仍走现有签名代理，避免把访问者 IP 暴露给发件人
async function decorateEmailContent(c, row, content) {
	if (!content) return '';

	const attRows = await orm(c).select({
		attId: att.attId,
		key: att.key,
		contentId: att.contentId
	}).from(att).where(and(
		eq(att.emailId, Number(row.emailId)),
		eq(att.userId, Number(row.userId))
	)).all();

	const byKey = new Map();
	const byCid = new Map();
	for (const item of attRows) {
		byKey.set(String(item.key || '').replace(/^attachments\//, ''), item.attId);
		if (item.contentId) {
			byCid.set(String(item.contentId).replace(/^<|>$/g, ''), item.attId);
		}
	}

	let result = String(content);

	// 新数据：{{domain}}attachments/<key>
	for (const match of new Set((result.match(/\{\{domain\}\}attachments\/[^"'\s<>)]+/g) || []))) {
		const key = match.replace('{{domain}}attachments/', '').split('?')[0];
		const attId = byKey.get(key);
		if (!attId) continue;
		const url = await makeFileUrl(c, row, 'att', attId, 'v');
		result = result.split(match).join(url);
	}

	// 旧数据：绝对/相对 /attachments/<key>
	for (const match of result.match(/(?:https?:\/\/[^"'\s<>)]+)?\/attachments\/[^"'\s<>)]+/g) || []) {
		const key = match.split('/attachments/')[1].split('?')[0];
		const attId = byKey.get(key);
		if (!attId) continue;
		const url = await makeFileUrl(c, row, 'att', attId, 'v');
		result = result.split(match).join(url);
	}

	// 少数历史数据仍存 cid:
	for (const match of new Set((result.match(/cid:[^"'\s<>)]+/g) || []))) {
		const cid = match.replace(/^cid:/, '');
		const attId = byCid.get(cid);
		if (!attId) continue;
		const url = await makeFileUrl(c, row, 'att', attId, 'v');
		result = result.split(match).join(url);
	}

	// 远程图片走与阅读区一致的签名代理（绑定分享所有者 uid）
	result = await proxyService.signRemoteImages(c, result, Number(row.userId));
	// 与阅读区同一套消毒：删危险标签、on* 事件、危险协议、版面级居中
	return sanitizeEmailHtml(result);
}

function gatePage(row, target, options = {}) {
	const title = row.title || '受保护的分享';
	const needCode = !!row.code && !options.skipCode;
	const needPassword = !!row.passwordHash;
	const error = options.error
		? `<div class="error">${escapeHtml(options.error)}</div>`
		: '';
	const query = new URLSearchParams();
	if (options.exp) query.set('exp', String(options.exp));
	if (options.sig) query.set('sig', String(options.sig));
	if (options.nonce) query.set('n', String(options.nonce));
	const action = `/s/${encodeURIComponent(row.token)}/unlock${query.toString() ? `?${query.toString()}` : ''}`;
	const codeField = needCode ? `
		<label for="code">取件码</label>
		<input id="code" name="code" autocomplete="off" maxlength="16" inputmode="text" placeholder="请输入 8 位取件码">
	` : '';
	const passwordField = needPassword ? `
		<label for="password">访问密码</label>
		<input id="password" name="password" type="password" autocomplete="off" placeholder="请输入访问密码">
	` : '';
	return htmlResponse(pageDocument(title, `
		<div class="gate">
			<div class="card">
				<h1>${escapeHtml(title)}</h1>
				<p>该分享需要验证后才能查看。</p>
				${error}
				<form method="post" action="${action}">
					${codeField}
					${passwordField}
					<button type="submit">查看内容</button>
				</form>
			</div>
			<div class="brand">OTSCUP Mail</div>
		</div>
	`));
}

function errorPage(message, status = 404) {
	return htmlResponse(pageDocument('分享不可用', `
		<div class="gate">
			<div class="card">
				<h1>分享不可用</h1>
				<p>${escapeHtml(message)}</p>
			</div>
			<div class="brand">OTSCUP Mail</div>
		</div>
	`), status);
}

function tooManyPage() {
	return errorPage('验证失败次数过多，请稍后再试。', 429);
}

function unavailablePage() {
	return errorPage('服务暂时不可用，请稍后重试。', 503);
}

const PREVIEW_EXTS = ['pdf', 'txt', 'text', 'json', 'log', 'xml', 'yml', 'yaml', 'ini', 'md', 'csv', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];

function canPreview(filename, mime) {
	const ext = String(filename || '').split('.').pop().toLowerCase();
	if (PREVIEW_EXTS.includes(ext)) return true;
	return /^(image\/(png|jpe?g|gif|webp|bmp)|application\/pdf|text\/plain|text\/csv|application\/json)/i.test(mime || '');
}

async function renderAttachmentList(c, row, attList) {
	if (!attList.length) return '';
	const downloadAllowed = canDownload(row);
	const downloadExhausted = Number(row.allowDownload) === 1 && !downloadAllowed;
	const items = [];
	for (const item of attList) {
		const previewable = canPreview(item.filename, item.mimeType);
		const viewUrl = previewable ? await makeFileUrl(c, row, 'att', item.attId, 'v') : '';
		const downloadUrl = downloadAllowed
			? await makeFileUrl(c, row, 'att', item.attId, 'd')
			: '';
		const actions = [];
		if (viewUrl) actions.push(`<a href="${viewUrl}" target="_blank" rel="noopener noreferrer">查看</a>`);
		if (downloadUrl) actions.push(`<a href="${downloadUrl}">下载</a>`);
		if (!downloadUrl && downloadExhausted) actions.push('<span class="muted">下载次数已用完</span>');
		if (!actions.length) actions.push('<span class="muted">不可预览</span>');
		items.push(`
			<div class="att-item">
				<span class="name">${escapeHtml(item.filename || 'attachment')}</span>
				<span class="size">${formatBytes(item.size)}</span>
				${actions.join('')}
			</div>
		`);
	}
	return `
		<div class="att-list">
			<h2>附件（${attList.length}）</h2>
			${items.join('')}
		</div>
	`;
}

async function renderEmailShare(c, row, emailRow) {
	const body = await decorateEmailContent(c, row, emailRow.content);
	const attList = await orm(c).select().from(att).where(and(
		eq(att.emailId, Number(row.emailId)),
		eq(att.userId, Number(row.userId)),
		eq(att.type, 0),
		isNull(att.contentId)
	)).all();

	const attBlock = await renderAttachmentList(c, row, attList);
	const subject = emailRow.subject || row.title || '(无主题)';
	const from = emailRow.name ? `${emailRow.name} <${emailRow.sendEmail || ''}>` : (emailRow.sendEmail || '');
	const time = emailRow.createTime || '';
	const contentHtml = body || `<pre style="white-space:pre-wrap;word-break:break-word">${escapeHtml(emailRow.text || '')}</pre>`;

	return htmlResponse(pageDocument(subject, `
		<div class="wrap">
			<div class="card">
				<div class="head">
					<h1>${escapeHtml(subject)}</h1>
					<div class="meta">
						${from ? `<span>发件人：${escapeHtml(from)}</span>` : ''}
						${time ? `<span>${escapeHtml(time)}</span>` : ''}
					</div>
					${row.allowDownload === 1 ? '' : '<div class="notice">此分享仅开放查看，未开放原文件下载。</div>'}
					${row.allowDownload === 1 && !canDownload(row) ? '<div class="notice">该分享的下载次数已用完。</div>' : ''}
				</div>
				<div class="body">${contentHtml}</div>
				${attBlock}
			</div>
			<div class="brand">OTSCUP Mail · 由分享者通过 OTSCUP 分享</div>
		</div>
	`));
}

async function renderFileShare(c, row, kindKey, meta) {
	const filename = meta.filename || row.title || 'attachment';
	const mime = meta.mimeType || 'application/octet-stream';
	const ext = String(filename).split('.').pop().toLowerCase();

	const viewUrl = await makeFileUrl(c, row, kindKey, meta.id, 'v');
	const downloadAllowed = canDownload(row);
	const downloadUrl = downloadAllowed
		? await makeFileUrl(c, row, kindKey, meta.id, 'd')
		: '';

	let preview = '';
	if (/^image\/(png|jpe?g|gif|webp|bmp)$/i.test(mime) || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext)) {
		preview = `<img class="preview-img" src="${viewUrl}" alt="${escapeHtml(filename)}">`;
	} else if (mime === 'application/pdf' || ext === 'pdf') {
		preview = `<iframe class="preview" src="${viewUrl}" title="${escapeHtml(filename)}"></iframe>`;
	}

	const actionItems = [];
	if (!preview && canPreview(filename, mime)) {
		actionItems.push(`<a class="button" href="${viewUrl}" target="_blank" rel="noopener noreferrer">在线查看</a>`);
	}
	if (downloadUrl) {
		actionItems.push(`<a class="button" href="${downloadUrl}">下载原文件</a>`);
	}
	if (!downloadUrl && Number(row.allowDownload) === 1 && Number(row.downloadLimit) > 0
		&& Number(row.downloadCount) >= Number(row.downloadLimit)) {
		actionItems.push('<span class="muted">下载次数已用完</span>');
	}
	if (!actionItems.length) {
		actionItems.push('<span class="muted">未开放下载</span>');
	}

	return htmlResponse(pageDocument(filename, `
		<div class="wrap">
			<div class="card">
				<div class="head">
					<h1>${escapeHtml(filename)}</h1>
					<div class="meta">
						<span>${formatBytes(meta.size)}</span>
						<span>${escapeHtml(meta.mimeType || '')}</span>
					</div>
				</div>
				<div class="body">
					${preview || ''}
					<div style="margin-top:16px">${actionItems.join(' ')}</div>
				</div>
			</div>
			<div class="brand">OTSCUP Mail</div>
		</div>
	`));
}

async function renderContentPage(c, row, target) {
	// 查看次数在进入正文前已通过原子 UPDATE 扣减，这里只负责渲染
	if (target.kind === 'email') return renderEmailShare(c, row, target.emailRow);
	if (target.kind === 'att') {
		return renderFileShare(c, row, 'att', {
			id: target.attRow.attId,
			filename: target.attRow.filename,
			mimeType: target.attRow.mimeType,
			size: target.attRow.size
		});
	}
	return renderFileShare(c, row, 'file', {
		id: target.fileRow.fileId,
		filename: target.fileRow.filename,
		mimeType: target.fileRow.mimeType,
		size: target.fileRow.size
	});
}

// 公开取件页展示用：只返回文件名/大小/是否可预览，不签发任何文件地址。
// 真正的查看/下载仍由 /s/:token 页面按权限与次数发放，避免绕过扣减。
async function pickupFileList(c, row, target) {
	const LIMIT = 20;
	if (target.kind === 'email') {
		const rows = await orm(c).select().from(att).where(and(
			eq(att.emailId, Number(row.emailId)),
			eq(att.userId, Number(row.userId)),
			eq(att.type, 0),
			isNull(att.contentId)
		)).all();
		return {
			total: rows.length,
			items: rows.slice(0, LIMIT).map(item => ({
				filename: item.filename,
				size: Number(item.size || 0),
				previewable: canPreview(item.filename, item.mimeType)
			}))
		};
	}
	const meta = target.kind === 'att' ? target.attRow : target.fileRow;
	return {
		total: 1,
		items: [{
			filename: meta.filename,
			size: Number(meta.size || 0),
			previewable: canPreview(meta.filename, meta.mimeType)
		}]
	};
}

async function uniqueCode(c) {
	for (let i = 0; i < 6; i++) {
		const code = generatePickupCode();
		const exists = await orm(c).select({ shareId: share.shareId }).from(share)
			.where(eq(share.code, code)).get();
		if (!exists) return code;
	}
	throw new BizError('取件码生成失败，请重试', 500);
}

async function uniqueToken(c) {
	for (let i = 0; i < 6; i++) {
		const token = generateShareToken();
		const exists = await orm(c).select({ shareId: share.shareId }).from(share)
			.where(eq(share.token, token)).get();
		if (!exists) return token;
	}
	throw new BizError('分享链接生成失败，请重试', 500);
}

function isShareUniqueConflict(error) {
	const message = String(error?.message || error || '');
	return /UNIQUE constraint failed/i.test(message) && /share\.(token|code)/i.test(message);
}

function toPublicShare(c, row) {
	const expired = isShareExpired(row.expireTime);
	const viewLimit = Number(row.viewLimit || 0);
	const downloadLimit = Number(row.downloadLimit || 0);
	const viewExhausted = viewLimit > 0 && Number(row.viewCount || 0) >= viewLimit;
	const downloadExhausted = downloadLimit > 0 && Number(row.downloadCount || 0) >= downloadLimit;
	return {
		shareId: row.shareId,
		kind: row.kind,
		title: row.title,
		url: `${origin(c)}/s/${encodeURIComponent(row.token)}`,
		token: row.token,
		code: row.code || '',
		expireTime: row.expireTime,
		expired,
		allowDownload: row.allowDownload === 1,
		viewLimit,
		downloadLimit,
		viewExhausted,
		downloadExhausted,
		active: row.status === SHARE_STATUS.ON && !expired && !viewExhausted && !downloadExhausted,
		hasPassword: !!row.passwordHash,
		viewCount: row.viewCount,
		downloadCount: row.downloadCount,
		status: row.status,
		createTime: row.createTime
	};
}

const shareService = {

	SHARE_KIND,

	async create(c, params, userId) {
		const kind = Number(params.kind);
		if (![SHARE_KIND.EMAIL, SHARE_KIND.ATT, SHARE_KIND.FILE].includes(kind)) {
			throw new BizError('分享类型不支持', 400);
		}

		let emailId = 0;
		let attId = 0;
		let fileId = 0;
		let title = '';

		if (kind === SHARE_KIND.EMAIL) {
			const row = await orm(c).select().from(email).where(and(
				eq(email.emailId, Number(params.emailId) || 0),
				eq(email.userId, userId)
			)).get();
			if (!row) throw new BizError('邮件不存在', 404);
			emailId = row.emailId;
			title = String(params.title || row.subject || '(无主题)').slice(0, 200);
		} else if (kind === SHARE_KIND.ATT) {
			const row = await orm(c).select().from(att).where(and(
				eq(att.attId, Number(params.attId) || 0),
				eq(att.userId, userId),
				eq(att.type, 0)
			)).get();
			if (!row) throw new BizError('附件不存在', 404);
			emailId = row.emailId;
			attId = row.attId;
			title = String(row.filename || 'attachment').slice(0, 200);
		} else {
			const row = await orm(c).select().from(userFile).where(and(
				eq(userFile.fileId, Number(params.fileId) || 0),
				eq(userFile.userId, userId),
				eq(userFile.isDel, 0)
			)).get();
			if (!row) throw new BizError('文件不存在', 404);
			fileId = row.fileId;
			title = String(row.filename || 'attachment').slice(0, 200);
		}

		const expireDays = normalizeExpireDays(params.expireDays);
		const expireTime = expireDays ? dayjs().add(expireDays, 'day').format('YYYY-MM-DD HH:mm:ss') : null;

		const allowDownload = (params.allowDownload === false || params.allowDownload === 0 || params.allowDownload === '0') ? 0 : 1;
		const viewLimit = normalizeCountLimit(params.viewLimit);
		// 关闭下载时下载次数上限无意义，直接归零
		const downloadLimit = allowDownload === 1 ? normalizeCountLimit(params.downloadLimit) : 0;

		const password = String(params.password || '');
		if (password && (password.length < 4 || password.length > 64)) {
			throw new BizError('访问密码长度需在 4-64 位之间', 400);
		}
		const hashed = password ? await cryptoUtils.hashPassword(password, c) : { salt: '', hash: '' };

		const mode = params.mode === 'code' ? 'code' : 'link';
		let code = '';
		let token = '';
		let row = null;
		// token/code 都有唯一索引：并发下"先查后插"仍可能撞上，撞了重新生成再试，不把 500 抛给用户
		for (let attempt = 0; attempt < 6; attempt++) {
			code = mode === 'code' ? await uniqueCode(c) : '';
			token = await uniqueToken(c);
			try {
				row = await orm(c).insert(share).values({
					userId,
					token,
					kind,
					emailId,
					attId,
					fileId,
					title,
					code,
					passwordHash: hashed.hash,
					passwordSalt: hashed.salt,
					expireTime,
					allowDownload,
					viewLimit,
					downloadLimit,
					status: SHARE_STATUS.ON
				}).returning().get();
				break;
			} catch (e) {
				if (!isShareUniqueConflict(e)) throw e;
				if (attempt === 5) throw new BizError('分享创建失败，请重试', 409);
			}
		}

		return {
			shareId: row.shareId,
			token,
			url: `${origin(c)}/s/${encodeURIComponent(token)}`,
			code,
			expireTime,
			allowDownload: allowDownload === 1,
			viewLimit,
			downloadLimit,
			requireCode: !!code,
			hasPassword: !!hashed.hash
		};
	},

	async list(c, userId) {
		const rows = await orm(c).select().from(share)
			.where(eq(share.userId, userId))
			.orderBy(desc(share.shareId))
			.limit(100).all();
		return rows.map(row => toPublicShare(c, row));
	},

	// 邮件详情附件行用：单个附件维度的分享状态与累计查看/下载次数
	async attachmentStats(c, emailId, userId) {
		const id = Number(emailId) || 0;
		if (!id) return {};
		const { results } = await c.env.db.prepare(`
			SELECT
				s.att_id AS attId,
				COUNT(*) AS shareCount,
				COALESCE(SUM(s.view_count), 0) AS viewCount,
				COALESCE(SUM(s.download_count), 0) AS downloadCount,
				SUM(CASE WHEN s.status = 1
					AND (s.expire_time IS NULL OR s.expire_time > datetime('now'))
					AND (s.view_limit = 0 OR s.view_count < s.view_limit)
					AND (s.download_limit = 0 OR s.download_count < s.download_limit)
					THEN 1 ELSE 0 END) AS activeCount
			FROM share s
			JOIN attachments a ON a.att_id = s.att_id AND a.user_id = s.user_id
			WHERE s.user_id = ? AND s.kind = 1 AND a.email_id = ? AND a.type = 0
			GROUP BY s.att_id
		`).bind(userId, id).all();

		const map = {};
		for (const row of results || []) {
			map[row.attId] = {
				shareCount: Number(row.shareCount || 0),
				activeCount: Number(row.activeCount || 0),
				viewCount: Number(row.viewCount || 0),
				downloadCount: Number(row.downloadCount || 0)
			};
		}
		return map;
	},

	async revoke(c, shareId, userId) {
		const row = await orm(c).select().from(share).where(and(
			eq(share.shareId, Number(shareId) || 0),
			eq(share.userId, userId)
		)).get();
		if (!row) throw new BizError('分享不存在', 404);
		await orm(c).update(share).set({ status: SHARE_STATUS.OFF })
			.where(and(eq(share.shareId, row.shareId), eq(share.userId, userId))).run();
		return { shareId: row.shareId };
	},

	// GET /s/:token
	async page(c, token) {
		// 缺表时限流与 nonce 一次性都失效，入口直接 fail-closed
		try {
			await assertShareHardeningTables(c);
		} catch (e) {
			if (e?.code === 503) return unavailablePage();
			throw e;
		}
		const row = await loadShare(c, token);
		if (!row) return errorPage('分享不存在、已过期或已被取消。', 404);
		const target = await loadTarget(c, row);
		if (!target) return errorPage('分享的内容已被删除或不可用。', 404);
		if (isShareExhausted(row)) return exhaustedPage(row);

		const needCode = !!row.code;
		const exp = c.req.query('exp');
		const sig = c.req.query('sig');
		const nonce = c.req.query('n');
		let codeVerified = false;
		let passwordVerified = false;
		if (needCode) {
			const unlockState = await checkUnlockSig(c, row.shareId, exp, sig, nonce);
			codeVerified = unlockState.valid;
			passwordVerified = unlockState.withPassword;
			if (!codeVerified) {
				return gatePage(row, target);
			}
		}
		// 入口签名已经证明密码验证过时不再重复要密码；否则仍然进密码页
		if (row.passwordHash && !(codeVerified && passwordVerified)) {
			return gatePage(row, target, { skipCode: codeVerified, exp, sig, nonce });
		}
		// 一次性入口签名：真正放行正文前原子消费，重放只能回到验证页
		if (codeVerified && !await consumeUnlockNonce(c, nonce)) {
			return gatePage(row, target);
		}
		const consumed = await consumeViewOrPage(c, row);
		if (consumed.error) return consumed.error;
		return renderContentPage(c, consumed.row, target);
	},

	// POST /s/:token/unlock
	async unlock(c, token) {
		try {
			await assertShareHardeningTables(c);
		} catch (e) {
			if (e?.code === 503) return unavailablePage();
			throw e;
		}
		const row = await loadShare(c, token);
		if (!row) return errorPage('分享不存在、已过期或已被取消。', 404);
		const target = await loadTarget(c, row);
		if (!target) return errorPage('分享的内容已被删除或不可用。', 404);
		if (isShareExhausted(row)) return exhaustedPage(row);

		const failKey = `share:fail:${row.shareId}:${clientIp(c)}`;
		if (await rateRead(c, failKey) >= 10) return tooManyPage();

		let form = {};
		try {
			form = await c.req.parseBody();
		} catch {
			form = {};
		}

		const nonce = c.req.query('n');
		let ok = true;
		let codeFromForm = false;
		// 取件页跳转过来时带一次性签名，已验证过取件码，这里不再要求重复输入
		const unlockState = await checkUnlockSig(
			c, row.shareId, c.req.query('exp'), c.req.query('sig'), nonce
		);
		const codeVerified = unlockState.valid;
		if (row.code && !codeVerified) {
			codeFromForm = timingSafeEqual(normalizePickupCode(form.code), row.code);
			ok = codeFromForm;
		}
		// 带 unlock-pw 签名时密码在取件页已经校验过，不再要求第二遍
		if (ok && row.passwordHash && !unlockState.withPassword) {
			ok = await cryptoUtils.verifyPassword(String(form.password || ''), row.passwordSalt, row.passwordHash);
		}

		if (!ok) {
			await rateBump(c, failKey, 600);
			return gatePage(row, target, {
				error: '取件码或密码不正确。',
				skipCode: codeVerified,
				exp: c.req.query('exp'),
				sig: c.req.query('sig'),
				nonce
			});
		}

		// 链接入口只允许用一次：已消费过的签名即使密码正确，也要求重新输入取件码
		if (codeVerified && !codeFromForm && !await consumeUnlockNonce(c, nonce)) {
			return gatePage(row, target, { error: '取件链接已使用，请重新输入取件码。' });
		}

		await rateClear(c, failKey);
		const consumed = await consumeViewOrPage(c, row);
		if (consumed.error) return consumed.error;
		return renderContentPage(c, consumed.row, target);
	},

	// GET /pick
	pickupPage(c, options = {}) {
		const error = options.error ? `<div class="error">${escapeHtml(options.error)}</div>` : '';
		return htmlResponse(pageDocument('取件', `
			<div class="gate">
				<div class="card">
					<h1>输入取件码</h1>
					<p>请输入分享者提供的 8 位取件码。</p>
					${error}
					<form method="post" action="/pick">
						<label for="code">取件码</label>
						<input id="code" name="code" autocomplete="off" maxlength="16" inputmode="text" placeholder="例如 A2B3C4D5">
						<button type="submit">取件</button>
					</form>
				</div>
				<div class="brand">OTSCUP Mail</div>
			</div>
		`));
	},

	// POST /pick
	async pickup(c) {
		try {
			await assertShareHardeningTables(c);
		} catch (e) {
			if (e?.code === 503) return unavailablePage();
			throw e;
		}
		const ip = clientIp(c);
		const bucket = new Date().toISOString().slice(0, 13);
		const key = `share:pick:${ip}:${bucket}`;
		if (await rateRead(c, key) >= 30) return tooManyPage();
		await rateBump(c, key, 3700);

		let form = {};
		try {
			form = await c.req.parseBody();
		} catch {
			form = {};
		}

		const code = normalizePickupCode(form.code);
		if (!code) return this.pickupPage(c, { error: '请输入取件码。' });

		const row = await orm(c).select().from(share).where(and(
			eq(share.code, code),
			eq(share.status, SHARE_STATUS.ON)
		)).get();
		if (!row || isShareExpired(row.expireTime)) {
			return this.pickupPage(c, { error: '取件码无效或分享已失效。' });
		}
		const target = await loadTarget(c, row);
		if (!target) return this.pickupPage(c, { error: '分享的内容已被删除或不可用。' });
		if (isShareExhausted(row)) return this.pickupPage(c, { error: '该分享查看或下载次数已用完。' });

		// 取件成功后发一个 10 分钟的一次性入口签名（带 nonce），避免在 URL 里暴露取件码
		const { exp, sig, nonce } = await makeUnlockSig(c, row.shareId);
		return new Response(null, {
			status: 303,
			headers: {
				Location: `/s/${encodeURIComponent(row.token)}?exp=${exp}&sig=${sig}&n=${nonce}`,
				'Cache-Control': 'no-store'
			}
		});
	},

	// POST /pick/check：公开取件页使用的 JSON 接口，只把取件码换成一次性入口地址。
	// 查看/下载次数、nonce 一次性、失败限流全部沿用现有逻辑，不在这里放行文件流。
	async pickupCheck(c) {
		try {
			await assertShareHardeningTables(c);
		} catch (e) {
			if (e?.code === 503) {
				return c.json({ code: 503, message: '取件服务暂时不可用，请稍后重试。', data: null }, 503);
			}
			throw e;
		}

		const ip = clientIp(c);
		const bucket = new Date().toISOString().slice(0, 13);
		const rateKey = `share:pick:${ip}:${bucket}`;
		if (await rateRead(c, rateKey) >= 30) {
			return c.json({ code: 429, message: '尝试验证次数过多，请稍后再试。', data: null }, 429);
		}
		await rateBump(c, rateKey, 3700);

		let body = {};
		try {
			body = await c.req.json();
		} catch {
			body = {};
		}

		const code = normalizePickupCode(body.code);
		if (!isPickupCodeFormat(code)) {
			return c.json({ code: 200, message: 'success', data: { ok: false, reason: 'invalid_code' } });
		}

		const row = await orm(c).select().from(share).where(and(
			eq(share.code, code),
			eq(share.status, SHARE_STATUS.ON)
		)).get();
		const reason = pickupFailureReason(row);
		if (reason) {
			return c.json({ code: 200, message: 'success', data: { ok: false, reason } });
		}

		const target = await loadTarget(c, row);
		if (!target) {
			return c.json({ code: 200, message: 'success', data: { ok: false, reason: 'unavailable' } });
		}

		let withPassword = false;
		if (row.passwordHash) {
			const password = String(body.password || '');
			if (!password) {
				return c.json({
					code: 200,
					message: 'success',
					data: { ok: false, reason: 'need_password', title: row.title || '' }
				});
			}
			const failKey = `share:fail:${row.shareId}:${ip}`;
			if (await rateRead(c, failKey) >= 10) {
				return c.json({ code: 429, message: '验证失败次数过多，请稍后再试。', data: null }, 429);
			}
			const passed = await cryptoUtils.verifyPassword(password, row.passwordSalt, row.passwordHash);
			if (!passed) {
				await rateBump(c, failKey, 600);
				return c.json({ code: 200, message: 'success', data: { ok: false, reason: 'bad_password' } });
			}
			await rateClear(c, failKey);
			withPassword = true;
		}

		const { exp, sig, nonce } = await makeUnlockSig(c, row.shareId, 600, { password: withPassword });
		const files = await pickupFileList(c, row, target);
		return c.json({
			code: 200,
			message: 'success',
			data: {
				ok: true,
				redirect: `/s/${encodeURIComponent(row.token)}?exp=${exp}&sig=${sig}&n=${nonce}`,
				share: {
					title: row.title || '',
					kind: Number(row.kind),
					allowDownload: Number(row.allowDownload) === 1,
					hasPassword: !!row.passwordHash,
					expireTime: row.expireTime,
					viewLimit: Number(row.viewLimit || 0),
					downloadLimit: Number(row.downloadLimit || 0)
				},
				files
			}
		});
	},

	// GET /s/:token/f/att/:attId 与 /s/:token/f/file/:fileId
	async serveFile(c, token, kindKey, id) {
		const row = await loadShare(c, token);
		if (!row) return new Response('Not Found', { status: 404 });

		const download = c.req.query('download') === '1';
		if (download && row.allowDownload !== 1) {
			return new Response('Forbidden', { status: 403 });
		}
		const scope = download ? 'd' : 'v';
		const exp = c.req.query('exp');
		const sig = c.req.query('sig');
		const vs = c.req.query('vs');
		if (!await checkFileSig(c, row.shareId, kindKey, Number(id), scope, vs, exp, sig)) {
			return new Response('Forbidden', { status: 403 });
		}

		// 查看次数用满后，只有"扣掉最后一次查看"的那次渲染产生的地址（vs 匹配当前计数）还能取到；
		// 否则已签发的直链会成为绕过次数的后门。
		if (scope === 'v') {
			const fresh = await orm(c).select().from(share).where(eq(share.shareId, row.shareId)).get();
			if (!canServeViewFile({ ...(fresh || row), vs })) {
				return new Response('Gone', { status: 410 });
			}
		}

		let key = '';
		let filename = '';
		let mime = '';
		let size = 0;

		if (kindKey === 'att') {
			const attRow = await orm(c).select().from(att).where(and(
				eq(att.attId, Number(id)),
				eq(att.userId, Number(row.userId))
			)).get();
			if (!attRow) return new Response('Not Found', { status: 404 });
			// 整封邮件分享只能取本邮件的附件；单附件分享只能取指定附件
			if (Number(row.kind) === SHARE_KIND.EMAIL && Number(attRow.emailId) !== Number(row.emailId)) {
				return new Response('Forbidden', { status: 403 });
			}
			if (Number(row.kind) === SHARE_KIND.ATT && Number(attRow.attId) !== Number(row.attId)) {
				return new Response('Forbidden', { status: 403 });
			}
			key = attRow.key;
			filename = attRow.filename;
			mime = attRow.mimeType;
			size = attRow.size;
		} else if (kindKey === 'file') {
			const fileRow = await orm(c).select().from(userFile).where(and(
				eq(userFile.fileId, Number(id)),
				eq(userFile.userId, Number(row.userId)),
				eq(userFile.isDel, 0)
			)).get();
			if (!fileRow) return new Response('Not Found', { status: 404 });
			if (Number(row.kind) !== SHARE_KIND.FILE || Number(fileRow.fileId) !== Number(row.fileId)) {
				return new Response('Forbidden', { status: 403 });
			}
			key = fileRow.key;
			filename = fileRow.filename;
			mime = fileRow.mimeType;
			size = fileRow.size;
		} else {
			return new Response('Not Found', { status: 404 });
		}

		const obj = await r2Service.getObj(c, key);
		if (!obj) return new Response('Not Found', { status: 404 });

		// 先确认对象存在再扣减下载次数，避免对象丢失也消耗次数
		if (download && !await tryConsumeDownload(c, row)) {
			return errorPage('该分享已失效或下载次数已用完。', 410);
		}

		const contentType = obj.httpMetadata?.contentType || mime || 'application/octet-stream';
		const unsafe = unsafeInline(filename, contentType);
		const finalType = unsafe ? 'application/octet-stream' : contentType;
		const disposition = (download || unsafe)
			? `attachment; filename="${safeFilename(filename)}"; filename*=UTF-8''${encodeURIComponent(safeFilename(filename))}`
			: `inline; filename="${safeFilename(filename)}"; filename*=UTF-8''${encodeURIComponent(safeFilename(filename))}`;

		const headers = new Headers({
			'Content-Type': finalType,
			'Content-Disposition': disposition,
			'Cache-Control': 'private, max-age=300',
			'X-Content-Type-Options': 'nosniff',
			'Referrer-Policy': 'no-referrer'
		});
		if (size) headers.set('Content-Length', String(size));
		return new Response(obj.body || obj, { status: 200, headers });
	}
};

export default shareService;
