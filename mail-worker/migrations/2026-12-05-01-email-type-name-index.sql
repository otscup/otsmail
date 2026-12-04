-- OTSMail 生产 D1 增量迁移：常用发件人统计覆盖索引（2026-12-05）
--
-- 背景：analysis-service 的「常用发件人」按 `type = 0 AND name <> ''` 分组统计 name，
-- 原先没有以 type 打头的 name 索引，每次都要全表扫描 email（实测单次 3000+ 行）。
-- 新增 (type, name) 覆盖索引后，分组与过滤都只走索引，不再回表读整行。
--
-- 执行方式（任选其一）：
--   1) wrangler d1 execute otsmail --remote --config wrangler.production.toml --file=./migrations/2026-12-05-01-email-type-name-index.sql
--   2) 调 GET /api/init/migrate 并带请求头 x-init-secret: <init_secret>
--
-- 幂等：CREATE INDEX IF NOT EXISTS，重复执行无副作用。

CREATE INDEX IF NOT EXISTS idx_email_type_name ON email(type, name);
