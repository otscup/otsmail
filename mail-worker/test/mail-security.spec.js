import { describe, expect, it } from 'vitest';
import { parseAuthResults, extractOtp } from '../src/utils/mail-security';

describe('mail security metadata', () => {
	it('reads spf/dmarc plus smtp.mailfrom and header.from', () => {
		const result = parseAuthResults([
			{ key: 'Authentication-Results', value: 'mx.google.com; spf=pass smtp.mailfrom=a.com; dmarc=fail header.from=a.com' }
		]);
		expect(result).toEqual({ spf: 'pass', dmarc: 'fail', smtpMailfrom: 'a.com', headerFrom: 'a.com' });
	});

	it('returns empty values without headers', () => {
		expect(parseAuthResults([])).toEqual({ spf: '', dmarc: '', smtpMailfrom: '', headerFrom: '' });
	});

	it('只读第一个 Authentication-Results，忽略后续同名头', () => {
		const result = parseAuthResults([
			{ key: 'Authentication-Results', value: 'mx.cloudflare.net; spf=pass smtp.mailfrom=a.com; dkim=pass; dmarc=pass header.from=a.com' },
			{ key: 'Authentication-Results', value: 'evil.example; spf=fail smtp.mailfrom=evil.com; dmarc=fail header.from=evil.com' }
		]);
		expect(result).toEqual({ spf: 'pass', dmarc: 'pass', smtpMailfrom: 'a.com', headerFrom: 'a.com' });
	});

	it('第一个头没有通过结果时不会到后续头里找', () => {
		expect(parseAuthResults([
			{ key: 'Authentication-Results', value: 'mx.cloudflare.net; spf=none; dmarc=none' },
			{ key: 'Authentication-Results', value: 'mx.cloudflare.net; spf=pass; dmarc=pass' }
		])).toEqual({ spf: 'none', dmarc: 'none', smtpMailfrom: '', headerFrom: '' });
	});

	it('忽略 ARC-Authentication-Results', () => {
		expect(parseAuthResults([
			{ key: 'ARC-Authentication-Results', value: 'i=1; mx.cloudflare.net; spf=pass; dmarc=pass' }
		])).toEqual({ spf: '', dmarc: '', smtpMailfrom: '', headerFrom: '' });
	});

	it('extracts a keyword-adjacent code', () => {
		expect(extractOtp({ subject: '登录验证', text: '您的验证码是 483920，10 分钟内有效' }).code).toBe('483920');
	});

	it('extracts a code that appears before the keyword', () => {
		expect(extractOtp({ subject: 'Sign in', text: '483920 is your verification code. It expires in 10 minutes.' }).code).toBe('483920');
	});

	it('does not treat an order number as a code', () => {
		expect(extractOtp({ subject: 'Order 20261031', text: 'Order 20261031 shipped' }).code).toBe('');
	});

	it('extracts the first verification link', () => {
		expect(extractOtp({ text: 'Open https://example.com/verify?token=abc to continue' }).link)
			.toBe('https://example.com/verify?token=abc');
	});
});
