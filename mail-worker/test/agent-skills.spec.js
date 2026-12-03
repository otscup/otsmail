import { describe, expect, it } from 'vitest';
import { AGENT_SKILLS, listSkills, getSkill, buildSkillInstruction } from '../src/agent/skills.js';

describe('agent skills', () => {
	it('ships the three preset skills', () => {
		expect(listSkills().map(item => item.id)).toEqual([
			'invoice_week', 'contact_timeline', 'subscription_unsubscribe'
		]);
	});

	it('restricts each skill to its fixed tool set', () => {
		const invoice = getSkill('invoice_week');
		expect(invoice.tools).toContain('find_attachments');
		expect(invoice.tools).not.toContain('send_email');
		expect(AGENT_SKILLS.every(skill => skill.tools.every(name => typeof name === 'string'))).toBe(true);
	});

	it('requires contact parameter for the timeline skill', () => {
		expect(() => buildSkillInstruction(getSkill('contact_timeline'), {})).toThrow('缺少参数');
		const text = buildSkillInstruction(getSkill('contact_timeline'), { contact: 'alice@example.com' });
		expect(text).toContain('alice@example.com');
	});

	it('rejects unknown skills', () => {
		expect(getSkill('nope')).toBeNull();
		expect(() => buildSkillInstruction(null, {})).toThrow('技能不存在');
	});
});
