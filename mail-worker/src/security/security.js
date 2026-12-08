import BizError from '../error/biz-error';
import constant from '../const/constant';
import jwtUtils from '../utils/jwt-utils';
import KvConst from '../const/kv-const';
import dayjs from 'dayjs';
import userService from '../service/user-service';
import authCache from '../service/auth-cache';
import sessionHeartbeat from '../service/session-heartbeat';
import permService from '../service/perm-service';
import { t } from '../i18n/i18n'
import mcpService from '../service/mcp-service';
import app from '../hono/hono';

// Match by path segment: /email/send must not match /email/sendxxx, or sibling routes borrow each other's permission.
export function pathMatches(path, prefix) {
	if (path === prefix) return true;
	if (!path.startsWith(prefix)) return false;
	return path.charAt(prefix.length) === '/';
}

const exclude = [
	'/login',
	'/register',
	'/password/reset',
	'/oss',
	'/setting/websiteConfig',
	'/webhooks',
	'/init',
	'/email/wsock',
	'/public/genToken',
	'/telegram',
	'/test',
	'/oauth',
	'/push/key',
	'/version',
	'/proxy/image',
	'/proxy/css',
	'/s',
	'/pick',
	'/.well-known'
];

export const requirePerms = [
	'/email/send',
	'/email/schedule',
	'/email/retry',
	'/email/delete',
	'/email/clearDeleted',
	'/account/list',
	'/account/delete',
	'/account/add',
	'/my/delete',
	'/analysis/echarts',
	'/analysis/usage',
	'/analysis/cloudflare',
	'/analysis/insight',
	'/update/check',
	'/role/add',
	'/role/list',
	'/role/delete',
	'/role/tree',
	'/role/selectUse',
	'/role/set',
	'/role/setDefault',
	'/allEmail/list',
	'/allEmail/delete',
	'/allEmail/batchDelete',
	'/allEmail/latest',
	'/setting/setBackground',
	'/setting/deleteBackground',
	'/setting/set',
	'/setting/query',
	'/setting/setBlacklist',
	'/setting/webhookTest',
	'/setting/tgWebhook',
	'/setting/aiModels',
	'/setting/senderProviders',
	'/setting/senderProviders/test',
	'/setting/senderProviders/dns',
	'/user/delete',
	'/user/setPwd',
	'/user/setStatus',
	'/user/setType',
	'/user/list',
	'/user/restore',
	'/user/resetSendCount',
	'/user/add',
	'/user/deleteAccount',
	'/user/allAccount',
	'/user/permList',
	'/user/permSet',
	'/regKey/add',
	'/regKey/list',
	'/regKey/delete',
	'/regKey/clearNotUse',
	'/regKey/history',
	'/share/create',
	'/file',
	'/drive',
	'/ai'
];

export const premKey = {
	'email:delete': ['/email/delete', '/email/clearDeleted'],
	'email:send': ['/email/send', '/email/schedule', '/email/retry'],
	'account:add': ['/account/add'],
	'account:query': ['/account/list'],
	'account:delete': ['/account/delete'],
	'my:delete': ['/my/delete'],
	'role:add': ['/role/add'],
	'role:set': ['/role/set','/role/setDefault'],
	'role:query': ['/role/list', '/role/tree', '/role/selectUse'],
	'role:delete': ['/role/delete'],
	'user:query': ['/user/list','/user/allAccount','/user/permList'],
	'user:add': ['/user/add'],
	'user:reset-send': ['/user/resetSendCount'],
	'user:set-pwd': ['/user/setPwd'],
	'user:set-status': ['/user/setStatus', '/user/restore'],
	'user:set-type': ['/user/setType','/user/permSet'],
	'user:delete': ['/user/delete','/user/deleteAccount'],
	'all-email:query': ['/allEmail/list','/allEmail/latest'],
	'all-email:delete': ['/allEmail/delete','/allEmail/batchDelete'],
	'setting:query': ['/setting/query'],
	'setting:set': ['/setting/set', '/setting/setBackground','/setting/deleteBackground','/setting/setBlacklist','/setting/webhookTest','/setting/tgWebhook','/setting/aiModels','/setting/senderProviders','/setting/senderProviders/test','/setting/senderProviders/dns'],
	'analysis:query': ['/analysis/echarts', '/analysis/usage', '/analysis/cloudflare', '/analysis/insight'],
	'reg-key:add': ['/regKey/add'],
	'reg-key:query': ['/regKey/list','/regKey/history'],
	'reg-key:delete': ['/regKey/delete','/regKey/clearNotUse'],
	'share:create': ['/share/create'],
	'file:use': ['/file'],
	'drive:use': ['/drive'],
	'ai:use': ['/ai/reply', '/ai/summary', '/ai/polish', '/ai/classify', '/ai/command', '/ai/agent', '/ai/skills', '/ai/memory', '/ai/schedules', '/ai/reports', '/ai/mcp'],
};

app.use('*', async (c, next) => {

	const path = c.req.path;

	// Streamable HTTP 鏃犵姸鎬佹ā寮忎笉鎻愪緵 GET SSE / DELETE 浼氳瘽锛涘厛浜庨壌鏉冭繑鍥?405銆?
	if (path === '/mcp' && (c.req.method === 'GET' || c.req.method === 'DELETE')) {
		return c.text('', 405, { Allow: 'POST' });
	}

	const index = exclude.findIndex(item => {
		return pathMatches(path, item);
	});

	if (index > -1) {
		return await next();
	}

	if (pathMatches(path, '/public')) {

		const userPublicToken = await c.env.kv.get(KvConst.PUBLIC_KEY);
		const publicToken = c.req.header(constant.TOKEN_HEADER);
		// KV 里没有公共 token（从未签发 / 30 天过期 / 被删）时必须直接拒绝：
		// 否则 null 与缺失请求头都会被归一成空串，constantTimeEqual('', '') 会放行所有请求。
		if (!userPublicToken) {
			throw new BizError(t('publicTokenFail'), 401);
		}
		if (!constantTimeEqual(publicToken || '', userPublicToken)) {
			throw new BizError(t('publicTokenFail'), 401);
		}
		return await next();
	}


	// Token 鍙粠 Authorization 澶磋鍙栵紝閬垮厤鍑虹幇鍦?URL銆佷唬鐞嗗拰璁块棶鏃ュ織涓?
	const jwt = c.req.header(constant.TOKEN_HEADER);

	// MCP 璁块棶浠ょ墝锛坢cp_ 鍓嶇紑锛夛細涓?JWT 鍏辩敤鍚屼竴濂楃敤鎴蜂笂涓嬫枃涓庢潈闄愭牎楠岋紝鍙槸涓嶆煡 KV 浼氳瘽琛?
	const mcpAuth = await mcpService.verifyBearer(c, jwt);

	if (mcpAuth) {
		const mcpOn = c.env.mcp_switch === true || String(c.env.mcp_switch).toLowerCase() === 'true';
		if (!mcpOn) throw new BizError('MCP is disabled', 401);
		// 只允许 mcp_ 令牌访问 MCP 端点本身（POST/GET/DELETE /mcp）：
		// 前缀匹配会让令牌顺带访问 /mcp/token/*、/mcp/client/*，从而自我复制或改绑定。
		if (path !== '/mcp' && path !== '/mcp/') throw new BizError('MCP token only valid for /mcp', 403);
	}

	const result = mcpAuth ? { userId: mcpAuth.userId, token: null, viaMcp: true } : await jwtUtils.verifyToken(c, jwt);

	if (!result) {
		throw new BizError(t('authExpired'), 401);
	}

	const { userId, token } = result;
	const authInfo = await authCache.get(c, userId);

	if (!authInfo) {
		throw new BizError(t('authExpired'), 401);
	}

	if (!result.viaMcp && !authInfo.tokens.includes(token)) {
		throw new BizError(t('authExpired'), 401);
	}

	// 绯荤粺绠＄悊鍛樻潈闄愪笉鑳藉彧淇?KV 蹇収锛氶檷绾у悗鏃у揩鐓ф渶澶氳繕鑳芥椿鍒拌法澶┿€?
	if (!result.viaMcp && Number(authInfo.user.type) === 0) {
		const liveUser = await userService.selectById(c, userId);
		if (!liveUser || Number(liveUser.type) !== 0) {
			throw new BizError(t('authExpired'), 401);
		}
	}

	const permIndex = requirePerms.findIndex(item => {
		return pathMatches(path, item);
	});

	if (permIndex > -1) {

		const permKeys = await permService.userPermKeys(c, authInfo.user.userId);

		const userPaths = permKeyToPaths(permKeys);

		const userPermIndex = userPaths.findIndex(item => {
			return pathMatches(path, item);
		});

		// 0 鏄郴缁熺鐞嗗憳瑙掕壊锛涗笉鍐嶆寜閭瀛楃涓叉斁琛?
		if (userPermIndex === -1 && Number(authInfo.user.type) !== 0) {
			throw new BizError(t('unauthorized'), 403);
		}

	}

	const now = dayjs();
	// 心跳：默认只更新 D1 active_time，不再为了活跃时间回写 KV。
	// 跨天刷新 refreshTime / 用户级活跃信息仍在 apply 里写一次 KV。
	// 回滚：heartbeat_write_kv_switch=1 退回老行为（活跃时间照旧写 KV + D1 补建行）。
	await sessionHeartbeat.apply(c, authInfo, userId, result.viaMcp ? null : token, now);

	c.set('user',authInfo.user)

	return await next();
});

function constantTimeEqual(a, b) {
	const left = new TextEncoder().encode(String(a));
	const right = new TextEncoder().encode(String(b));
	if (left.length !== right.length) return false;
	let diff = 0;
	for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
	return diff === 0;
}

function permKeyToPaths(permKeys) {

	const paths = [];

	for (const key of permKeys) {
		const routeList = premKey[key];
		if (routeList && Array.isArray(routeList)) {
			paths.push(...routeList);
		}
	}
	return paths;
}
