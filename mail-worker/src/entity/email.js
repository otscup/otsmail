import { sqliteTable, text, integer} from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
export const email = sqliteTable('email', {
	emailId: integer('email_id').primaryKey({ autoIncrement: true }),
	sendEmail: text('send_email'),
	name: text('name'),
	accountId: integer('account_id').notNull(),
	userId: integer('user_id').notNull(),
	subject: text('subject'),
	code: text('code').default('').notNull(),
	authSpf: text('auth_spf').default('').notNull(),
	authDmarc: text('auth_dmarc').default('').notNull(),
	otpLink: text('otp_link').default('').notNull(),
	listUnsubscribe: text('list_unsubscribe').default('').notNull(),
	listUnsubscribePost: text('list_unsubscribe_post').default('').notNull(),
	text: text('text'),
	content: text('content'),
	cc: text('cc').default('[]'),
	bcc: text('bcc').default('[]'),
	recipient: text('recipient'),
	toEmail: text('to_email').default('').notNull(),
	toName: text('to_name').default('').notNull(),
	inReplyTo: text('in_reply_to').default(''),
	relation: text('relation').default(''),
	messageId: text('message_id').default(''),
	// 会话键：References 根 / In-Reply-To / 自身 Message-ID / 主题+参与人+时间桶
	threadKey: text('thread_key').default('').notNull(),
	type: integer('type').default(0).notNull(),
	status: integer('status').default(0).notNull(),
	resendEmailId: text('resend_email_id'),
	// 实际投递渠道：resend/brevo/mailjet/elastic/smtp2go/cloudflare，站内邮件为空
	sendProvider: text('send_provider').default('').notNull(),
	message: text('message'),
	unread: integer('unread').default(0).notNull(),
	createTime: text('create_time').default(sql`CURRENT_TIMESTAMP`).notNull(),
	isDel: integer('is_del').default(0).notNull(),
	// 垃圾邮件：黑名单命中自动置 1，也可手动标记；与 isDel 互相独立
	spam: integer('spam').default(0).notNull(),
	// Gmail 式收件分类：primary/social/promotion/updates/ads/spam
	category: text('category').default('primary').notNull()
});
export default email
