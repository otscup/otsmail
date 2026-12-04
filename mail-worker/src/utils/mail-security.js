// 入站邮件安全标记与验证码/验证链接提取。只做保守规则，不调用 AI。

/**
 * 从原始邮件头里读 SPF/DMARC。
 *
 * Cloudflare Email Routing 作为接收 MX 时，会在调用 Worker 前前置一条
 * `Authentication-Results: mx.cloudflare.net; ...`；发件人同样可以在邮件里自带同名头。
 * 官方文档要求按原始顺序只读第一个 Authentication-Results 字段，不要合并后续字段
 * （合并后无法区分哪一段是 Cloudflare 写入的，发件人可借此伪造 spf/dmarc=pass）。
 *
 * 依赖：MIME 解析器（postal-mime）保留邮件头的原始顺序，且 Cloudflare 前置行为不变。
 * 若将来换成自建 MX 或其它转发链路，需要重新评估这里的信任来源。
 */
export function parseAuthResults(headers = []) {
	const first = (Array.isArray(headers) ? headers : [])
		.find(item => /^authentication-results$/i.test(item?.key || ''));
	const raw = String(first?.value || '');
	const pick = name => {
		const match = raw.match(new RegExp(`\\b${name}\\s*=\\s*([a-z]+)`, 'i'));
		return match ? match[1].toLowerCase() : '';
	};
	// SPF 校验的是信封域（smtp.mailfrom），DMARC 绑定的是 From 头域（header.from）。
	// 调用方需要拿这两个域与真实 From 域做对齐，否则伪造 From 白名单发件人即可绕过。
	const pickDomain = name => {
		const match = raw.match(new RegExp(`\\b${name}\\s*=\\s*([^\\s;()]+)`, 'i'));
		return match ? match[1].trim().toLowerCase() : '';
	};
	return {
		spf: pick('spf'),
		dmarc: pick('dmarc'),
		smtpMailfrom: pickDomain('smtp\\.mailfrom'),
		headerFrom: pickDomain('header\\.from')
	};
}

function plainHtml(html) {
	return String(html || '')
		.replace(/<(script|style|head|title)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&nbsp;/gi, ' ')
		.replace(/&amp;/gi, '&')
		.replace(/&lt;/gi, '<')
		.replace(/&gt;/gi, '>')
		.replace(/&quot;/gi, '"');
}

export function extractOtp(email = {}) {
	const raw = `${email.subject || ''}\n${email.text || ''}\n${plainHtml(email.html || '')}`.slice(0, 20000);
	const codeMatch = raw.match(/(?:验证码|校验码|动态码|动态密码|一次性密码|verification\s+code|security\s+code|one[-\s]?time\s+(?:password|code)|passcode|\botp\b|code\s*(?:is|:))\s*[^\d]{0,24}(\d{4,8})/i)
		|| raw.match(/(\d{4,8})[^\d]{0,24}(?:is|as)\s+(?:your|the)?\s*(?:verification|security|one[-\s]?time|login)?\s*(?:code|pin|passcode)/i);
	const code = codeMatch ? codeMatch[1] : '';
	const urls = raw.match(/https?:\/\/[^\s<>"']+/gi) || [];
	const link = urls
		.map(item => item.replace(/[),.;!?]+$/, ''))
		.find(item => /(verify|confirm|activate|activation|reset|token|signin|login|code)/i.test(item)) || '';
	return { code, link: link.slice(0, 1000) };
}
