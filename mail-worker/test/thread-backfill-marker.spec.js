import { afterEach, describe, expect, it, vi } from 'vitest';
import { warmupAll } from '../src/service/thread-service';

const MARKER_KEY = 'thread:backfill:done';

// 最小 ctx：KV 用一个对象模拟，D1 统计 prepare 次数；所有查询都返回空结果，
// 即「没有待回填数据」的稳态。
function fakeC(marker) {
	const store = marker ? { [MARKER_KEY]: JSON.stringify(marker) } : {};
	const state = { dbPrepare: 0, kvReads: 0 };
	const c = {
		env: {
			kv: {
				async get(key) {
					state.kvReads++;
					if (store[key] === undefined) return null;
					return JSON.parse(store[key]);
				},
				async put(key, value) {
					store[key] = value;
				}
			},
			db: {
				prepare() {
					state.dbPrepare++;
					return {
						bind() {
							return this;
						},
						async all() {
							return { results: [] };
						},
						async first() {
							return null;
						},
						async run() {
							return { meta: { changes: 1 } };
						}
					};
				},
				async batch() {
					return [];
				}
			}
		},
		store,
		state
	};
	return c;
}

afterEach(() => {
	vi.useRealTimers();
});

describe('会话回填完成标记', () => {
	it('标记在 24 小时内时 warmup 直接短路，不碰 D1', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-12-05T08:00:00Z'));
		const c = fakeC({ doneAt: Date.now() - 60 * 60 * 1000 });

		const result = await warmupAll(c);

		expect(result.skipped).toBe(true);
		expect(result.reason).toBe('completed');
		expect(result.keysUpdated).toBe(0);
		expect(result.threadsUpdated).toBe(0);
		// 关键：标记命中后不应再有任何 D1 查询，避免每 5 分钟全表扫描
		expect(c.state.dbPrepare).toBe(0);
		expect(c.state.kvReads).toBe(1);
	});

	it('标记过期（超过 24 小时）后重新回填并刷新标记时间', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-12-05T08:00:00Z'));
		const staleAt = Date.now() - 25 * 60 * 60 * 1000;
		const c = fakeC({ doneAt: staleAt });

		const result = await warmupAll(c);

		expect(result.skipped).toBe(false);
		expect(result.keysUpdated).toBe(0);
		expect(result.threadsUpdated).toBe(0);
		// 过期后必须重新查 D1 复核
		expect(c.state.dbPrepare).toBeGreaterThan(0);
		expect(JSON.parse(c.store[MARKER_KEY]).doneAt).toBe(Date.now());
	});

	it('首轮回填全 0 后写标记，下一轮直接短路', async () => {
		const c = fakeC(null);

		const first = await warmupAll(c);
		expect(first.skipped).toBe(false);
		expect(c.store[MARKER_KEY]).toBeTruthy();
		const preparesAfterFirst = c.state.dbPrepare;
		expect(preparesAfterFirst).toBeGreaterThan(0);

		const second = await warmupAll(c);
		expect(second.skipped).toBe(true);
		expect(c.state.dbPrepare).toBe(preparesAfterFirst);
	});
});
