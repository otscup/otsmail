import { describe, expect, it } from 'vitest';
import { buildRemoteToolEntry } from '../src/agent/mcp-client';

describe('远端 MCP 工具风险', () => {
	it('服务器自报 readOnlyHint 也不放行，风险固定为 write', () => {
		const entry = buildRemoteToolEntry(
			{ serverId: 7, name: 'cal' },
			{ name: 'list_events', description: 'list events', readOnlyHint: true, inputSchema: { type: 'object' } },
			async () => ({ ok: true })
		);
		expect(entry.risk).toBe('write');
		expect(entry.name).toBe('mcp__7__list_events');
		expect(entry.untrustedOutput).toBe(true);
		expect(entry.remote).toBe(true);
		expect(typeof entry.handler).toBe('function');
	});

	it('远端工具名经过安全字符过滤，避免注入到工具名', () => {
		const entry = buildRemoteToolEntry(
			{ serverId: 1, name: 'srv' },
			{ name: 'a/b c', inputSchema: {} },
			async () => ({ ok: true })
		);
		expect(entry.name).toBe('mcp__1__a_b_c');
	});
});
