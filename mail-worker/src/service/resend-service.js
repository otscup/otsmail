import emailService from './email-service';
import { deliveryGuard, resolveDeliveryEvent } from '../utils/delivery-status';

const resendService = {

	async webhooks(c, body) {

		const resendEmailId = body?.data?.email_id;
		const update = resolveDeliveryEvent(body?.type, body?.data || {});
		if (!resendEmailId || !update) {
			// 未知事件/缺失 email_id：忽略即可。旧实现会把未知事件当成 SENT，
			// 导致已投递的邮件被乱序或新增事件回退状态。
			console.warn(`resend webhook ignored: type ${body?.type}, email_id ${resendEmailId}`);
			return;
		}

		const emailRow = await emailService.updateEmailStatus(c, {
			resendEmailId,
			status: update.status,
			message: update.message,
			excludeStatuses: deliveryGuard(update.status)
		})

		if (!emailRow) {
			// 未知邮件事件（历史数据、重复投递、被终态保护拦下的乱序事件）：正常返回，
			// 避免 Resend 因连续收到 500 而熔断关闭 Webhook
			console.warn(`resend webhook: no status change for ${resendEmailId}, type ${body?.type}`);
			return;
		}

	}
}

export default resendService;
