/**
 * 预置技能包：固定提示词 + 固定工具组合，用户点一下就跑。
 * 技能只限制"能用哪些工具"，不绕过风险分级——写动作依旧进待确认队列。
 */
export const AGENT_SKILLS = [
	{
		id: 'invoice_week',
		name: '整理本周发票',
		description: '找出本周发票/账单类邮件，读取附件并汇总金额、商户、日期',
		tools: ['list_emails', 'read_email', 'find_attachments', 'read_attachment'],
		params: [],
		instruction: [
			'整理本周发票。',
			'先用 list_emails 按关键词（invoice/发票/receipt/账单/order）检索最近的邮件，再用 find_attachments 找发票附件，',
			'必要时用 read_attachment 读取文本类附件。',
			'输出清单：日期、商户、金额、附件文件名、对应邮件ID；没有找到就明确说没有。',
			'只做只读操作，不要发信、不要删除、不要分享。'
		].join('\n')
	},
	{
		id: 'contact_timeline',
		name: '梳理联系人时间线',
		description: '按日期梳理某个联系人的来信，标出未读与待回复',
		tools: ['list_emails', 'read_email', 'search_contacts'],
		params: [{ name: 'contact', label: '联系人姓名或邮箱', required: true }],
		instruction: [
			'梳理联系人「{{contact}}」的来信时间线。',
			'先用 search_contacts 确认联系人，再用 list_emails 按该联系人的姓名/邮箱检索邮件，',
			'必要时用 read_email 读取正文。',
			'按时间从早到晚输出：日期、主题、一句话摘要、是否未读；最后给出"待回复"清单。',
			'只做只读操作，不要发信、不要删除。'
		].join('\n')
	},
	{
		id: 'subscription_unsubscribe',
		name: '梳理订阅邮件准备退订',
		description: '按发件人归类订阅/推广邮件，列出退订方式与数量，等待用户确认再操作',
		tools: ['list_emails', 'read_email'],
		params: [],
		instruction: [
			'梳理订阅邮件，准备批量退订。',
			'用 list_emails 检索近期订阅/推广类邮件（newsletter/unsubscribe/促销/订阅），读取必要正文确认退订方式。',
			'按发件人分组输出：发件人、邮件数量、退订链接或退订方式、最近一封的邮件ID。',
			'只列出清单，不要执行退订、不要发信、不要删除；需要动作时由用户确认。'
		].join('\n')
	}
];

export function listSkills() {
	return AGENT_SKILLS.map(skill => ({
		id: skill.id,
		name: skill.name,
		description: skill.description,
		tools: [...skill.tools],
		params: skill.params
	}));
}

export function getSkill(id) {
	return AGENT_SKILLS.find(skill => skill.id === String(id || '')) || null;
}

/**
 * 用参数渲染技能指令；缺少必填参数时抛错，避免把空值塞进提示词。
 */
export function buildSkillInstruction(skill, params = {}) {
	if (!skill) throw new Error('技能不存在');
	let text = String(skill.instruction || '');
	for (const param of skill.params || []) {
		const value = String(params?.[param.name] ?? '').trim();
		if (param.required && !value) {
			throw new Error(`缺少参数：${param.label || param.name}`);
		}
		text = text.split(`{{${param.name}}}`).join(value);
	}
	return text;
}
