-- otsmail Google Drive 归档/备份
-- 全部语句幂等，可重复执行；本文件只做定义，生产库需人工确认后再执行。

-- 每个用户一条 Google Drive 授权记录。
-- refresh_token 由服务端用 jwt_secret 派生密钥做 AES-GCM 加密（enc:v1:<iv>:<data>），不存明文。
CREATE TABLE IF NOT EXISTS drive_account (
	user_id INTEGER PRIMARY KEY,
	email TEXT NOT NULL DEFAULT '',
	refresh_token TEXT NOT NULL DEFAULT '',
	scope TEXT NOT NULL DEFAULT '',
	folder_id TEXT NOT NULL DEFAULT '',
	status INTEGER NOT NULL DEFAULT 1,
	last_error TEXT NOT NULL DEFAULT '',
	create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
	update_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- 逐文件备份状态：0=待备份 1=已备份 2=失败；失败可重试，attempts 记录尝试次数
CREATE TABLE IF NOT EXISTS drive_backup (
	backup_id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL,
	source TEXT NOT NULL DEFAULT 'email',
	att_id INTEGER NOT NULL DEFAULT 0,
	file_id INTEGER NOT NULL DEFAULT 0,
	key TEXT NOT NULL DEFAULT '',
	filename TEXT NOT NULL DEFAULT '',
	size INTEGER NOT NULL DEFAULT 0,
	drive_file_id TEXT NOT NULL DEFAULT '',
	status INTEGER NOT NULL DEFAULT 0,
	attempts INTEGER NOT NULL DEFAULT 0,
	error TEXT NOT NULL DEFAULT '',
	create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
	update_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- 邮件附件与文件柜文件各自唯一；非法 id（0）不参与唯一约束
CREATE UNIQUE INDEX IF NOT EXISTS idx_drive_backup_email ON drive_backup(user_id, att_id) WHERE source = 'email' AND att_id > 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_drive_backup_file ON drive_backup(user_id, file_id) WHERE source = 'upload' AND file_id > 0;
CREATE INDEX IF NOT EXISTS idx_drive_backup_status ON drive_backup(user_id, status, backup_id);
