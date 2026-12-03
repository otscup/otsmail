-- 分享与后台任务加固（2026-12-03）
-- 全部使用 IF NOT EXISTS，可重复执行。
-- 1) share_rate：分享解锁/取件的原子限流计数（取代 KV 读改写）
-- 2) share_unlock_nonce：取件签名的一次性 nonce
-- 3) task_lease：后台回填等定时工作的原子租约

CREATE TABLE IF NOT EXISTS share_rate (
	rate_key TEXT PRIMARY KEY,
	count INTEGER NOT NULL DEFAULT 0,
	expire_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_share_rate_expire ON share_rate(expire_at);

CREATE TABLE IF NOT EXISTS share_unlock_nonce (
	nonce TEXT PRIMARY KEY,
	share_id INTEGER NOT NULL,
	expire_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_share_unlock_expire ON share_unlock_nonce(expire_at);

CREATE TABLE IF NOT EXISTS task_lease (
	lease_key TEXT PRIMARY KEY,
	lease_until TEXT NOT NULL
);
