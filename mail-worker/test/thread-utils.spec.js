import { describe, expect, it } from 'vitest';
import {
	normalizeMessageId,
	parseMessageIdList,
	normalizeThreadSubject,
	deriveThreadKey
} from '../src/utils/thread-utils';
import { buildSummaryFilters, inInboxScope } from '../src/service/thread-service';

describe('会话键推导', () => {
	it('Message-ID 统一去尖括号、空白并转小写', () => {
		expect(normalizeMessageId(' <ABC@Example.COM> ')).toBe('abc@example.com');
		expect(normalizeMessageId('abc@example.com')).toBe('abc@example.com');
	});

	it('References 优先取第一个 Message-ID 作为会话根', () => {
		const key = deriveThreadKey({
			relation: '<root@example.com> <reply-1@example.com>',
			inReplyTo: '<reply-1@example.com>',
			messageId: '<reply-2@example.com>'
		});
		expect(key).toBe('m:root@example.com');
	});

	it('缺少 References 时退回 In-Reply-To，再退回自身 Message-ID', () => {
		expect(deriveThreadKey({ inReplyTo: '<parent@example.com>', messageId: '<child@example.com>' }))
			.toBe('m:parent@example.com');
		expect(deriveThreadKey({ messageId: '<alone@example.com>' }))
			.toBe('m:alone@example.com');
	});

	it('三种邮件头都缺失时才使用主题 + 参与人 + 30 天时间桶', () => {
		const row = {
			subject: 'Re: 月度对账单',
			sendEmail: 'billing@example.com',
			toEmail: 'me@example.com',
			recipient: JSON.stringify([{ address: 'ME@example.com', name: 'Me' }]),
			cc: '[]',
			createTime: '2026-11-01 08:00:00'
		};
		const key = deriveThreadKey(row);
		expect(key.startsWith('s:月度对账单|p:billing@example.com,me@example.com|w:')).toBe(true);
		expect(key).not.toContain('re:');
	});

	it('同主题同参与人跨 30 天桶会被拆开，避免月度账单并成巨型会话', () => {
		const base = {
			subject: 'Invoice',
			sendEmail: 'billing@example.com',
			toEmail: 'me@example.com',
			recipient: '[]',
			cc: '[]'
		};
		const first = deriveThreadKey({ ...base, createTime: '2026-01-02 00:00:00' });
		const second = deriveThreadKey({ ...base, createTime: '2026-03-02 00:00:00' });
		expect(first).not.toBe(second);
	});

	it('References 可以解析数组与裸 token 形式', () => {
		expect(parseMessageIdList(['<a@x>', 'b@x'])).toEqual(['a@x', 'b@x']);
		expect(parseMessageIdList('c@x d@x')).toEqual(['c@x', 'd@x']);
	});
});

describe('会话汇总口径', () => {
	it('只有收到的、未删除、非垃圾邮件进入收件箱会话汇总', () => {
		expect(inInboxScope({ userId: 1, type: 0, isDel: 0, spam: 0 })).toBe(true);
		expect(inInboxScope({ userId: 1, type: 1, isDel: 0, spam: 0 })).toBe(false);
		expect(inInboxScope({ userId: 1, type: 0, isDel: 1, spam: 0 })).toBe(false);
		expect(inInboxScope({ userId: 1, type: 0, isDel: 0, spam: 1 })).toBe(false);
		expect(inInboxScope({ userId: 0, type: 0, isDel: 0, spam: 0 })).toBe(false);
	});

	it('汇总列表过滤只读 thread_summary 的字段，不拼用户输入', () => {
		const { where, binds } = buildSummaryFilters({
			userId: 7,
			category: 'primary',
			status: '',
			text: '%_x',
			searchType: 'subject',
			startDate: '2026-01-01',
			endDate: ''
		});
		const sql = where.join(' AND ');
		expect(binds[0]).toBe(7);
		expect(sql).toContain('t.category = ?');
		expect(sql).toContain('t.latest_time >= ?');
		expect(sql).toContain(`t.subject COLLATE NOCASE LIKE ? ESCAPE '\\'`);
		expect(sql).not.toContain('%_x');
		// 通配符必须被转义成字面量，避免搜索 % / _ 命中全部会话
		expect(binds).toContain('%\\%\\_x%');
	});

	it('全部分类不追加 category 条件', () => {
		const { where } = buildSummaryFilters({ userId: 1, category: 'all', text: '' });
		expect(where.join(' AND ')).not.toContain('t.category = ?');
	});
});
