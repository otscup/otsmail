-- otsmail 分享次数上限与文件柜移除标记
-- 对应 init.js 的 otsmail_43DB。
-- 注意：SQLite 不支持 ADD COLUMN IF NOT EXISTS，执行前先用
-- PRAGMA table_info('share') 确认 view_limit / download_limit 不存在；
-- 其余 CREATE TABLE / CREATE INDEX 语句均幂等。

ALTER TABLE share ADD COLUMN view_limit INTEGER NOT NULL DEFAULT 0;
ALTER TABLE share ADD COLUMN download_limit INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS file_hidden (
	user_id INTEGER NOT NULL,
	att_id INTEGER NOT NULL,
	create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY (user_id, att_id)
);

CREATE INDEX IF NOT EXISTS idx_share_att_stats ON share(user_id, kind, att_id);
CREATE INDEX IF NOT EXISTS idx_share_file_stats ON share(user_id, kind, file_id);
