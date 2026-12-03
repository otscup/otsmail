-- otsmail AI Agent：信任边界 + 站内 agent + 技能/定时/记忆/MCP 客户端
-- 全部语句幂等，可重复执行；本文件只做定义，生产库需人工确认后再执行。

-- 用户 agent 配置：是否启用、专用触发地址（必须是该用户自己的收件地址）
CREATE TABLE IF NOT EXISTS agent_config (
	user_id INTEGER PRIMARY KEY,
	enabled INTEGER NOT NULL DEFAULT 0,
	inbound_address TEXT NOT NULL DEFAULT '',
	update_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
);
-- 专用地址只允许一个用户占用；空串不参与唯一约束
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_config_inbound ON agent_config(inbound_address) WHERE inbound_address <> '';

-- 允许用邮件触发 agent 的发件地址白名单（精确匹配，不支持通配）
CREATE TABLE IF NOT EXISTS agent_trusted_sender (
	user_id INTEGER NOT NULL,
	email TEXT NOT NULL,
	note TEXT NOT NULL DEFAULT '',
	create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY (user_id, email)
);

-- 一次 agent 运行：来源（web_chat / inbound_mail / schedule）由服务端判定，不接受客户端传值
CREATE TABLE IF NOT EXISTS agent_run (
	run_id TEXT PRIMARY KEY,
	user_id INTEGER NOT NULL,
	source TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'running',
	instruction TEXT NOT NULL DEFAULT '',
	tainted INTEGER NOT NULL DEFAULT 0,
	error TEXT NOT NULL DEFAULT '',
	create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
	finish_time DATETIME
);
CREATE INDEX IF NOT EXISTS idx_agent_run_user ON agent_run(user_id, create_time DESC);

-- 待确认动作：所有外发/破坏性动作先落这里，用户点确认后才执行
CREATE TABLE IF NOT EXISTS agent_pending_action (
	action_id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL,
	run_id TEXT NOT NULL DEFAULT '',
	tool_name TEXT NOT NULL,
	args_json TEXT NOT NULL DEFAULT '{}',
	args_hash TEXT NOT NULL DEFAULT '',
	risk TEXT NOT NULL DEFAULT 'write',
	status TEXT NOT NULL DEFAULT 'pending',
	note TEXT NOT NULL DEFAULT '',
	result_json TEXT NOT NULL DEFAULT '',
	create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
	decided_time DATETIME
);
CREATE INDEX IF NOT EXISTS idx_agent_pending_user ON agent_pending_action(user_id, status, action_id DESC);

-- 信任判定拒绝/放行的审计日志（只追加，不做更新）
CREATE TABLE IF NOT EXISTS agent_audit (
	audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL DEFAULT 0,
	source TEXT NOT NULL DEFAULT '',
	action TEXT NOT NULL DEFAULT '',
	decision TEXT NOT NULL DEFAULT '',
	reason TEXT NOT NULL DEFAULT '',
	detail TEXT NOT NULL DEFAULT '',
	create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_audit_user ON agent_audit(user_id, audit_id DESC);

-- 定时任务：kind=daily/weekly，at_hour 为 UTC 小时（0-23），day_of_week 0=周日
CREATE TABLE IF NOT EXISTS agent_schedule (
	schedule_id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL,
	name TEXT NOT NULL DEFAULT '',
	kind TEXT NOT NULL DEFAULT 'daily',
	at_hour INTEGER NOT NULL DEFAULT 8,
	day_of_week INTEGER NOT NULL DEFAULT 1,
	instruction TEXT NOT NULL DEFAULT '',
	deliver TEXT NOT NULL DEFAULT 'inbox',
	enabled INTEGER NOT NULL DEFAULT 1,
	last_run_at DATETIME,
	next_run_at DATETIME,
	create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_schedule_due ON agent_schedule(enabled, next_run_at);

-- 定时任务产物（站内报告）
CREATE TABLE IF NOT EXISTS agent_report (
	report_id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL,
	schedule_id INTEGER NOT NULL DEFAULT 0,
	title TEXT NOT NULL DEFAULT '',
	content TEXT NOT NULL DEFAULT '',
	is_read INTEGER NOT NULL DEFAULT 0,
	create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_report_user ON agent_report(user_id, report_id DESC);

-- 记忆：scope=user/contact/domain，mem_key 在 scope 内唯一
CREATE TABLE IF NOT EXISTS agent_memory (
	memory_id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL,
	scope TEXT NOT NULL DEFAULT 'user',
	mem_key TEXT NOT NULL DEFAULT '',
	value TEXT NOT NULL DEFAULT '',
	source TEXT NOT NULL DEFAULT 'manual',
	create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
	update_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_memory_key ON agent_memory(user_id, scope, mem_key);

-- 外部 MCP 服务器（出站）：auth_value 用 jwt_secret 派生 AES-GCM 加密后存
CREATE TABLE IF NOT EXISTS agent_mcp_server (
	server_id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL,
	name TEXT NOT NULL DEFAULT '',
	url TEXT NOT NULL DEFAULT '',
	auth_header TEXT NOT NULL DEFAULT '',
	auth_value TEXT NOT NULL DEFAULT '',
	enabled INTEGER NOT NULL DEFAULT 1,
	create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_mcp_user ON agent_mcp_server(user_id, server_id);
