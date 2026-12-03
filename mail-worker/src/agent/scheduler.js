/**
 * 定时 agent 任务
 *
 * 复用现有 cron（wrangler triggers 每 5 分钟），到点执行用户创建的每日/每周任务。
 * 结果写到站内 agent_report；deliver=telegram 时额外走现有 Telegram 推送。
 * 定时运行与站内聊天共用 runner：只读动作直接执行，写动作一律进待确认队列。
 */
import * as store from './store.js';
import * as trust from './trust.js';
import { runAgent } from './runner.js';
import telegramService from '../service/telegram-service.js';

const MAX_PER_TICK = 5;

function pseudoContext(env) {
	return { env };
}

export async function runDueSchedules(env, scheduledTime) {
	const c = pseudoContext(env);
	const now = new Date(scheduledTime || Date.now()).toISOString();
	let due = [];
	try {
		due = await store.dueSchedules(c, now);
	} catch (e) {
		// 迁移未执行时静默跳过
		return { ran: 0 };
	}
	let ran = 0;
	for (const schedule of due.slice(0, MAX_PER_TICK)) {
		// 先原子抢占：cron 重叠时只有一个 tick 能把 next_run_at 推进成功
		let claimed = false;
		try {
			claimed = await store.claimScheduleRun(c, schedule);
		} catch (e) {
			console.warn('agent schedule claim failed', { scheduleId: schedule.scheduleId, message: e?.message });
			continue;
		}
		if (!claimed) continue;

		const runId = 'agent_cron_' + trust.randomHex(16);
		try {
			await store.createRun(c, {
				runId,
				userId: schedule.userId,
				source: trust.TRUST_SOURCE.SCHEDULE,
				instruction: schedule.instruction
			});
			const result = await runAgent({
				c,
				userId: schedule.userId,
				runId,
				source: trust.TRUST_SOURCE.SCHEDULE,
				instruction: schedule.instruction
			});
			const pendingText = result.pending?.length
				? `\n\n待确认动作 ${result.pending.length} 个（需在站内点确认后执行）。`
				: '';
			await store.addReport(c, {
				userId: schedule.userId,
				scheduleId: schedule.scheduleId,
				title: schedule.name || '定时任务',
				content: `${result.reply || ''}${pendingText}`
			});
			if (schedule.deliver === 'telegram') {
				try {
					await telegramService.sendAlert({ env }, `🤖 ${schedule.name || '定时任务'}\n${result.reply || ''}${pendingText}`);
				} catch (e) {
					console.warn('agent schedule telegram push failed', { scheduleId: schedule.scheduleId, message: e?.message });
				}
			}
			ran++;
		} catch (e) {
			console.error('agent schedule failed', { scheduleId: schedule.scheduleId, message: e?.message });
			await store.finishRun(c, { runId, status: 'failed', error: e?.message }).catch(() => {});
		}
	}
	return { ran };
}

export async function runQueuedRuns(env) {
	const c = pseudoContext(env);
	let runs = [];
	try {
		runs = await store.queuedRuns(c, trust.TRUST_SOURCE.INBOUND_MAIL, 3);
	} catch (e) {
		return { ran: 0 };
	}
	let ran = 0;
	for (const item of runs) {
		try {
			const claimed = await store.claimRun(c, item.runId);
			if (!claimed) continue;
			await runAgent({
				c,
				userId: item.userId,
				runId: item.runId,
				source: item.source,
				instruction: item.instruction
			});
			ran++;
		} catch (e) {
			console.error('inbound agent run failed', { runId: item.runId, message: e?.message });
			await store.finishRun(c, { runId: item.runId, status: 'failed', error: e?.message }).catch(() => {});
		}
	}
	return { ran };
}

export default { runDueSchedules, runQueuedRuns };
