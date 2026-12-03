import { describe, expect, it } from 'vitest';
import { formatMemoryPrompt } from '../src/agent/memory.js';

describe('agent memory prompt', () => {
	const entries = [
		{ scope: 'user', key: 'tone', value: '回复用简体中文，简短' },
		{ scope: 'domain', key: 'stripe.com', value: 'Stripe 的邮件归入 updates' },
		{ scope: 'contact', key: 'boss@example.com', value: '老板，优先处理' }
	];

	it('always includes user-level preferences', () => {
		const text = formatMemoryPrompt(entries, {});
		expect(text).toContain('回复用简体中文');
		expect(text).not.toContain('stripe.com');
	});

	it('filters domain and contact memories by sender', () => {
		const text = formatMemoryPrompt(entries, { sendEmail: 'alice@stripe.com' });
		expect(text).toContain('Stripe 的邮件归入 updates');
		expect(text).not.toContain('boss@example.com');
	});

	it('returns empty string when there is nothing relevant', () => {
		expect(formatMemoryPrompt([], {})).toBe('');
		expect(formatMemoryPrompt([{ scope: 'domain', key: 'other.com', value: 'x' }], { sendEmail: 'a@stripe.com' })).toBe('');
	});
});
