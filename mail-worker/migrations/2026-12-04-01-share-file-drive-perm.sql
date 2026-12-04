-- 分享 / 文件柜 / Drive 权限键（2026-12-04）
-- 幂等：已存在同 perm_key 时跳过；默认授予所有角色，保持升级前行为不变。
-- 与 src/init/init.js 的 otsmail_47DB 同一份逻辑。

INSERT INTO perm (perm_id, name, perm_key, pid, type, sort)
SELECT 63, '文件柜与分享', NULL, 0, 1, 5.3
WHERE NOT EXISTS (SELECT 1 FROM perm WHERE perm_id = 63);

INSERT INTO perm (perm_id, name, perm_key, pid, type, sort)
SELECT 64, '分享创建', 'share:create', 63, 2, 0
WHERE NOT EXISTS (SELECT 1 FROM perm WHERE perm_key = 'share:create');

INSERT INTO perm (perm_id, name, perm_key, pid, type, sort)
SELECT 65, '文件柜使用', 'file:use', 63, 2, 1
WHERE NOT EXISTS (SELECT 1 FROM perm WHERE perm_key = 'file:use');

INSERT INTO perm (perm_id, name, perm_key, pid, type, sort)
SELECT 66, '云盘使用', 'drive:use', 63, 2, 2
WHERE NOT EXISTS (SELECT 1 FROM perm WHERE perm_key = 'drive:use');

INSERT INTO role_perm (role_id, perm_id)
SELECT r.role_id, p.perm_id
FROM role r
CROSS JOIN perm p
WHERE p.perm_key IN ('share:create', 'file:use', 'drive:use')
	AND NOT EXISTS (
		SELECT 1 FROM role_perm rp WHERE rp.role_id = r.role_id AND rp.perm_id = p.perm_id
	);
