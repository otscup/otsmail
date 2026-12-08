import { emailConst } from '../const/entity-const';

const S = emailConst.status;

/**
 * 已出最终结果的投递状态。Resend 的事件不保证按顺序到达，
 * 一旦进入这些状态，就不能再被 email.sent / email.delivery_delayed 覆盖回去。
 */
export const TERMINAL_DELIVERY_STATUSES = [S.DELIVERED, S.BOUNCED, S.COMPLAINED, S.FAILED];

function safeBounce(value) {
	try {
		return JSON.stringify(value || {});
	} catch (e) {
		return '{}';
	}
}

/**
 * 把 Resend webhook 事件翻译成目标状态。
 * 未知事件（如开关后新增的 email.opened / email.clicked）必须返回 null 并忽略，
 * 不能像旧实现那样一律当成 SENT，否则会把已投递的邮件状态改回去。
 */
export function resolveDeliveryEvent(type, data = {}) {
	switch (String(type || '')) {
		case 'email.sent':
			return { status: S.SENT, message: null };
		case 'email.delivery_delayed':
			return { status: S.DELAYED, message: null };
		case 'email.delivered':
			return { status: S.DELIVERED, message: null };
		case 'email.complained':
			return { status: S.COMPLAINED, message: null };
		case 'email.bounced':
			return { status: S.BOUNCED, message: safeBounce(data?.bounce) };
		case 'email.failed':
			return { status: S.FAILED, message: data?.failed?.reason || 'failed' };
		default:
			return null;
	}
}

/**
 * 非终态事件只允许更新尚未进入终态的邮件；终态事件允许覆盖任意旧状态（例如失败后重试成功）。
 * 返回 null 表示不限制来源状态。
 */
export function deliveryGuard(targetStatus) {
	return TERMINAL_DELIVERY_STATUSES.includes(targetStatus) ? null : TERMINAL_DELIVERY_STATUSES;
}
