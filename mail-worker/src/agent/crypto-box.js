/**
 * 外部 MCP 服务器的认证信息加密（AES-GCM）
 *
 * 密钥由 jwt_secret 派生，不额外引入环境变量；密文格式 enc:v1:<iv>:<data>。
 * 同一份 jwt_secret 泄露时 D1 才能被解开，等于把密钥轮换和服务端密钥绑定。
 */
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const PREFIX = 'enc:v1:';

let cachedKey = null;
let cachedSecret = '';

async function deriveKey(secret) {
	if (!secret) throw new Error('jwt_secret is not configured');
	if (cachedKey && cachedSecret === secret) return cachedKey;
	const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`agent-mcp:${secret}`));
	cachedKey = await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
	cachedSecret = secret;
	return cachedKey;
}

function toB64(buf) {
	return btoa(String.fromCharCode(...new Uint8Array(buf)));
}

function fromB64(text) {
	return Uint8Array.from(atob(text), ch => ch.charCodeAt(0));
}

export async function encryptSecret(c, plain) {
	const value = String(plain || '');
	if (!value) return '';
	const key = await deriveKey(String(c?.env?.jwt_secret || ''));
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(value));
	return PREFIX + toB64(iv) + ':' + toB64(data);
}

export async function decryptSecret(c, payload) {
	const value = String(payload || '');
	if (!value) return '';
	if (!value.startsWith(PREFIX)) return value;
	const key = await deriveKey(String(c?.env?.jwt_secret || ''));
	const [, ivB64, dataB64] = value.slice(PREFIX.length).split(':');
	if (!ivB64 || !dataB64) return '';
	const data = await crypto.subtle.decrypt(
		{ name: 'AES-GCM', iv: fromB64(ivB64) },
		key,
		fromB64(dataB64)
	);
	return decoder.decode(data);
}
