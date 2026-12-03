import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { claimScheduleRun, claimPending } from '../src/agent/store';

// 把 node:sqlite 包成 D1 的最小接口（prepare/bind/run/first/all），用于验证真实 SQL 语义
function d1Adapter(db) {
	return {
		prepare(sql) {
			let params = [];
			const stmt = {
				bind(...args) {
					params = args;
					return stmt;
				},
				run() {
					const info = db.prepare(sql).run(...params);
					return { meta: { changes: Number(info.changes) } };
				},
				first() {
					return db.prepare(sql).get(...params) ?? null;
				},
				all() {
					return { results: db.prepare(sql).all(...params) };
				}
			};
			return stmt;
		}
	};
}

describe('定时任务原子抢占', () => {
	it('同一 next_run_at 只允许一个执行者抢到', async () => {
		const db = new DatabaseSync(':memory:');
		db.exec(`
			CREATE TABLE agent_schedule (
				schedule_id INTEGER PRIMARY KEY,
				kind TEXT NOT NULL DEFAULT 'daily',
				at_hour INTEGER NOT NULL DEFAULT 0,
				day_of_week INTEGER NOT NULL DEFAULT 0,
				last_run_at TEXT,
				next_run_at TEXT
			)
		`);
		db.exec(`INSERT INTO agent_schedule (schedule_id, kind, at_hour, day_of_week, next_run_at)
			VALUES (1, 'daily', 0, 0, '2026-12-01T00:00:00.000Z')`);

		const c = { env: { db: d1Adapter(db) } };
		const schedule = {
			scheduleId: 1,
			kind: 'daily',
			atHour: 0,
			dayOfWeek: 0,
			nextRunAt: '2026-12-01T00:00:00.000Z'
		};

		expect(await claimScheduleRun(c, schedule)).toBe(true);
		// 第二次用旧的 next_run_at 抢占必须失败，避免 cron 重叠时重复执行
		expect(await claimScheduleRun(c, schedule)).toBe(false);

		const row = db.prepare('SELECT last_run_at, next_run_at FROM agent_schedule WHERE schedule_id = 1').get();
		expect(row.last_run_at).toBeTruthy();
		expect(row.next_run_at).not.toBe('2026-12-01T00:00:00.000Z');
	});
});

describe('待确认动作抢占与收尾', () => {
	function makeDb() {
		const db = new DatabaseSync(':memory:');
		db.exec(`
			CREATE TABLE agent_pending_action (
				action_id INTEGER PRIMARY KEY,
				user_id INTEGER NOT NULL,
				status TEXT NOT NULL DEFAULT 'pending',
				decided_time TEXT
			)
		`);
		return db;
	}

	it('failed 可重试；executing 超时后也可重新抢占', async () => {
		const db = makeDb();
		db.exec(`INSERT INTO agent_pending_action (action_id, user_id, status) VALUES (1, 7, 'pending')`);
		const c = { env: { db: d1Adapter(db) } };

		expect(await claimPending(c, 7, 1)).toBe(true);
		// 正在执行中，不允许并发再确认
		expect(await claimPending(c, 7, 1)).toBe(false);

		// handler 抛错后置 failed，应允许用户再次确认
		db.exec(`UPDATE agent_pending_action SET status = 'failed' WHERE action_id = 1`);
		expect(await claimPending(c, 7, 1)).toBe(true);

		// 中断在 executing 且超过 10 分钟，允许人工收尾
		const stale = new Date(Date.now() - 11 * 60 * 1000).toISOString();
		db.prepare(`UPDATE agent_pending_action SET status = 'executing', decided_time = ? WHERE action_id = 1`).run(stale);
		expect(await claimPending(c, 7, 1)).toBe(true);

		// 刚抢占的 executing 不能被立刻重复抢占
		db.prepare(`UPDATE agent_pending_action SET status = 'executing', decided_time = ? WHERE action_id = 1`)
			.run(new Date().toISOString());
		expect(await claimPending(c, 7, 1)).toBe(false);
	});

	it('别人的动作无法抢占', async () => {
		const db = makeDb();
		db.exec(`INSERT INTO agent_pending_action (action_id, user_id, status) VALUES (2, 8, 'pending')`);
		const c = { env: { db: d1Adapter(db) } };
		expect(await claimPending(c, 9, 2)).toBe(false);
	});
});
