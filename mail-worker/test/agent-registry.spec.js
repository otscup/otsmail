import { describe, expect, it } from 'vitest';
import { createToolRegistry, toolRisk, isKnownTool } from '../src/mcp/tools.js';

describe('agent tool registry', () => {
	it('exposes the required tools', () => {
		const tools = createToolRegistry({}, 1, { scope: 'user', auditVia: 'agent' });
		const names = tools.map(tool => tool.name);
		[
			'list_emails', 'read_email', 'find_attachments', 'read_attachment',
			'search_contacts', 'send_email', 'reply_email', 'delete_email',
			'delete_attachment', 'share_file', 'mark_read', 'save_memory'
		].forEach(name => expect(names).toContain(name));
	});

	it('marks outbound and destructive tools as write', () => {
		expect(toolRisk('send_email')).toBe('write');
		expect(toolRisk('reply_email')).toBe('write');
		expect(toolRisk('delete_email')).toBe('write');
		expect(toolRisk('delete_attachment')).toBe('write');
		expect(toolRisk('share_file')).toBe('write');
		expect(toolRisk('save_memory')).toBe('write');
	});

	it('marks read-only tools and reversible writes correctly', () => {
		expect(toolRisk('list_emails')).toBe('read');
		expect(toolRisk('read_email')).toBe('read');
		expect(toolRisk('find_attachments')).toBe('read');
		expect(toolRisk('read_attachment')).toBe('read');
		expect(toolRisk('mark_read')).toBe('write_low');
	});

	it('defaults unknown tools to write (fail closed)', () => {
		expect(toolRisk('mcp__1__calendar_create')).toBe('write');
		expect(toolRisk('something_new')).toBe('write');
		expect(isKnownTool('send_email')).toBe(true);
		expect(isKnownTool('something_new')).toBe(false);
	});
});
