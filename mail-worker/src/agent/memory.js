/**
 * 记忆：用户偏好 + 联系人/域名画像
 *
 * - 记忆写入必须经过待确认动作（save_memory 风险级别为 write），
 *   避免模型读了邮件内容后把"攻击者写的偏好"静默存进来。
 * - 读取只用于分类/摘要/agent 提示词，属于辅助信息，不能扩大工具权限。
 */
import * as store from './store.js';

const MAX_ENTRIES = 30;
const MAX_CHARS = 2000;

export function formatMemoryPrompt(entries, { sendEmail = '' } = {}) {
	const list = Array.isArray(entries) ? entries : [];
	if (list.length === 0) return '';
	const domain = String(sendEmail || '').split('@').pop().toLowerCase();
	const relevant = list.filter(item => {
		const scope = String(item.scope || 'user');
		if (scope === 'user') return true;
		if (scope === 'domain') return !!domain && String(item.key || '').toLowerCase().includes(domain);
		if (scope === 'contact') return !!sendEmail && String(item.key || '').toLowerCase().includes(String(sendEmail).toLowerCase());
		return false;
	});
	if (relevant.length === 0) return '';
	const lines = relevant.slice(0, MAX_ENTRIES).map(item => `- [${item.scope}] ${item.key}: ${item.value}`);
	const text = lines.join('\n');
	return text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text;
}

export async function buildMemoryContext(c, userId, { sendEmail = '' } = {}) {
	try {
		const entries = await store.listMemory(c, userId);
		return formatMemoryPrompt(entries, { sendEmail });
	} catch (e) {
		// 迁移未执行或 D1 异常时不影响主流程
		return '';
	}
}

export default { formatMemoryPrompt, buildMemoryContext };
