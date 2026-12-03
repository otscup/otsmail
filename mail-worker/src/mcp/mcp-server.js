/**
 * otsmail MCP Server
 *
 * 工具实现统一放在 ./tools.js，站内 agent 复用同一份注册表：
 * - list_emails / read_email / find_attachments / read_attachment / search_contacts
 * - send_email / reply_email / delete_email / delete_attachment / share_file
 * - mark_read / save_memory
 *
 * 鉴权：复用现有 JWT（Authorization: Bearer），security 中间件校验，
 * 这里通过闭包拿到已鉴权的 (c, userId)。
 *
 * 安全（RBAC + 审计）：
 * - MCP 是单一 HTTP 端点，不能靠 security.js 的 requirePerms 做逐工具权限；
 *   工具内部用 permService 校验 email:send / email:delete 权限（admin 放行）。
 * - 每笔写操作打一条审计日志，标记 via mcp + accountId。
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import userContext from '../security/user-context.js';
import { createToolRegistry } from './tools.js';

function err(msg) {
	return { content: [{ type: 'text', text: msg }], isError: true };
}

function ok(data) {
	return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

export function createMcpServer(c) {
	const userId = userContext.getUserId(c);
	const server = new McpServer({ name: 'otsmail', version: '1.0.0' });
	const tools = createToolRegistry(c, userId, { scope: 'main_account', auditVia: 'mcp' });

	for (const tool of tools) {
		server.tool(tool.name, tool.description, tool.zod, async (args) => {
			try {
				return ok(await tool.handler(args));
			} catch (e) {
				return err(e?.message || String(e));
			}
		});
	}

	return server;
}

export default { createMcpServer };
