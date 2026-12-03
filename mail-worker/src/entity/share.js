import { sqliteTable, integer, text } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

// 分享记录：kind 0=整封邮件 1=单个附件 2=文件柜单个文件
// token 是链接分享的能力凭证；code 是取件码（可为空），二者都只由服务端生成。
export const share = sqliteTable('share', {
	shareId: integer('share_id').primaryKey({ autoIncrement: true }),
	userId: integer('user_id').notNull(),
	token: text('token').notNull(),
	kind: integer('kind').notNull().default(0),
	emailId: integer('email_id').notNull().default(0),
	attId: integer('att_id').notNull().default(0),
	fileId: integer('file_id').notNull().default(0),
	title: text('title').default('').notNull(),
	code: text('code').default('').notNull(),
	passwordHash: text('password_hash').default('').notNull(),
	passwordSalt: text('password_salt').default('').notNull(),
	expireTime: text('expire_time'),
	allowDownload: integer('allow_download').notNull().default(1),
	viewLimit: integer('view_limit').notNull().default(0),
	downloadLimit: integer('download_limit').notNull().default(0),
	viewCount: integer('view_count').notNull().default(0),
	downloadCount: integer('download_count').notNull().default(0),
	status: integer('status').notNull().default(1),
	createTime: text('create_time').default(sql`CURRENT_TIMESTAMP`).notNull()
});

// 文件柜里单独上传的文件；邮件附件仍复用 attachments 表，不重复存储。
export const userFile = sqliteTable('user_file', {
	fileId: integer('file_id').primaryKey({ autoIncrement: true }),
	userId: integer('user_id').notNull(),
	key: text('key').notNull(),
	filename: text('filename').notNull(),
	mimeType: text('mime_type').default('application/octet-stream').notNull(),
	size: integer('size').default(0).notNull(),
	source: text('source').default('upload').notNull(),
	isDel: integer('is_del').default(0).notNull(),
	createTime: text('create_time').default(sql`CURRENT_TIMESTAMP`).notNull()
});

// 文件柜里被用户主动移除的邮件附件；只影响文件柜展示，不删除邮件附件和 R2 对象
export const fileHidden = sqliteTable('file_hidden', {
	userId: integer('user_id').notNull(),
	attId: integer('att_id').notNull(),
	createTime: text('create_time').default(sql`CURRENT_TIMESTAMP`).notNull()
});
