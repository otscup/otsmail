import { describe, expect, it } from 'vitest';
import { emailConst } from '../src/const/entity-const';
import { deliveryGuard, resolveDeliveryEvent, TERMINAL_DELIVERY_STATUSES } from '../src/utils/delivery-status';

const S = emailConst.status;

describe('Resend 投递状态回写', () => {
	it('已知事件映射到对应状态', () => {
		expect(resolveDeliveryEvent('email.sent')).toMatchObject({ status: S.SENT, message: null });
		expect(resolveDeliveryEvent('email.delivery_delayed')).toMatchObject({ status: S.DELAYED, message: null });
		expect(resolveDeliveryEvent('email.delivered')).toMatchObject({ status: S.DELIVERED, message: null });
		expect(resolveDeliveryEvent('email.complained')).toMatchObject({ status: S.COMPLAINED, message: null });
		expect(resolveDeliveryEvent('email.bounced', { bounce: { type: 'hard' } }))
			.toMatchObject({ status: S.BOUNCED, message: '{"type":"hard"}' });
		expect(resolveDeliveryEvent('email.failed', { failed: { reason: 'mailbox full' } }))
			.toMatchObject({ status: S.FAILED, message: 'mailbox full' });
	});

	it('未知事件返回 null，不能回退成 SENT', () => {
		expect(resolveDeliveryEvent('email.opened')).toBeNull();
		expect(resolveDeliveryEvent('')).toBeNull();
		expect(resolveDeliveryEvent(undefined)).toBeNull();
	});

	it('bounce 数据不可序列化时不抛错', () => {
		const circular = {};
		circular.self = circular;
		expect(resolveDeliveryEvent('email.bounced', { bounce: circular })).toMatchObject({ status: S.BOUNCED, message: '{}' });
	});

	it('终态事件不受来源状态限制，非终态事件禁止覆盖终态', () => {
		for (const status of TERMINAL_DELIVERY_STATUSES) {
			expect(deliveryGuard(status)).toBeNull();
		}
		for (const status of [S.SENT, S.DELAYED]) {
			const guard = deliveryGuard(status);
			expect(guard).toEqual(expect.arrayContaining(TERMINAL_DELIVERY_STATUSES));
		}
	});
});
