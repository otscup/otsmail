import settingService from '../service/setting-service';
import emailUtils from '../utils/email-utils';
import {emailConst} from "../const/entity-const";
import {backfillThreadKeys, backfillThreadSummaries} from '../service/thread-service';

/**
 * 幂等加列：先查 PRAGMA table_info 判断列是否存在，只对缺失的列执行 ALTER。
 * 不要用 try/catch 吞异常——那样「列已存在」和「迁移真的失败」无法区分。
 */
async function ensureColumns(c, table, columns) {
	const info = await c.env.db.prepare(`PRAGMA table_info(${table});`).all();
	const existing = new Set((info?.results || []).map(row => row.name));
	const added = [];
	for (const column of columns) {
		if (existing.has(column.name)) continue;
		await c.env.db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column.ddl};`).run();
		added.push(column.name);
	}
	return added;
}

const dbInit = {
	async init(c) {

		const secret = c.req.header('x-init-secret') || '';

		// 初始化接口只允许用独立 init_secret 触发一次，绝不能复用 JWT 密钥
		if (!c.env.init_secret || secret !== c.env.init_secret) {
			return new Response('Not Found', { status: 404 });
		}

		if (await c.env.kv.get('init_done') === '1') {
			return new Response('Not Found', { status: 404 });
		}

		await this.intDB(c);
		await this.v1_1DB(c);
		await this.v1_2DB(c);
		await this.v1_3DB(c);
		await this.v1_3_1DB(c);
		await this.v1_4DB(c);
		await this.v1_5DB(c);
		await this.v1_6DB(c);
		await this.v1_7DB(c);
		await this.v2DB(c);
		await this.v2_3DB(c);
		await this.v2_4DB(c);
		await this.v2_5DB(c);
		await this.v2_6DB(c);
		await this.v2_7DB(c);
		await this.v2_8DB(c);
		await this.v2_9DB(c);
		await this.v3_0DB(c);
		await this.v3_1DB(c);
		await this.otsmail_1DB(c);
		await this.otsmail_2DB(c);
		await this.otsmail_3DB(c);
		await this.otsmail_4DB(c);
		await this.otsmail_5DB(c);
		await this.otsmail_6DB(c);
		await this.otsmail_12DB(c);
		await this.otsmail_7DB(c);
		await this.otsmail_10DB(c);
		await this.otsmail_11DB(c);
		await this.otsmail_aiDB(c);
		await this.otsmail_13DB(c);
		await this.otsmail_14DB(c);
		await this.otsmail_15DB(c);
		await this.otsmail_16DB(c);
		await this.otsmail_17DB(c);
		await this.otsmail_18DB(c);
		await this.otsmail_19DB(c);
		await this.otsmail_20DB(c);
		await this.otsmail_21DB(c);
		await this.otsmail_22DB(c);
		await this.otsmail_23DB(c);
		await this.otsmail_24DB(c);
		await this.otsmail_25DB(c);
		await this.otsmail_26DB(c);
		await this.otsmail_27DB(c);
		await this.otsmail_28DB(c);
		await this.otsmail_29DB(c);
		await this.otsmail_30DB(c);
		await this.otsmail_31DB(c);
		await this.otsmail_32DB(c);
		await this.otsmail_33DB(c);
		await this.otsmail_35DB(c);
		await this.otsmail_36DB(c);
		await this.otsmail_37DB(c);
		await this.otsmail_38DB(c);
		await this.otsmail_39DB(c);
		await this.otsmail_40DB(c);
		await this.otsmail_41DB(c);
		await this.otsmail_42DB(c);
		await this.otsmail_43DB(c);
		await this.otsmail_44DB(c);
		await this.otsmail_45DB(c);
		await this.otsmail_46DB(c);
		await this.otsmail_47DB(c);
		await this.otsmail_48DB(c);
		await this.otsmail_9DB(c);
		await settingService.refresh(c);
		await c.env.kv.put('init_done', '1');
		return c.text('success');
	},

	/**
	 * 增量迁移入口：与 init() 的 init_done 门禁解耦。
	 * 已初始化过的库不会再进 init()，只有这里能补列 / 建表；每条迁移自身幂等，可重复执行。
	 * 鉴权沿用 x-init-secret，缺失或错误一律 404，不暴露接口存在。
	 */
	async migrate(c) {
		const secret = c.req.header('x-init-secret') || '';
		if (!c.env.init_secret || secret !== c.env.init_secret) {
			return new Response('Not Found', { status: 404 });
		}

		const addedColumns = await this.otsmail_32DB(c);
		await this.otsmail_33DB(c);
		addedColumns.passkey = await this.otsmail_34DB(c);
		await this.otsmail_35DB(c);
		addedColumns.emailCountTotals = await this.otsmail_36DB(c);
		await this.otsmail_37DB(c);
		addedColumns.twoFactorPendingSecret = await this.otsmail_38DB(c);
		addedColumns.sendProvider = await this.otsmail_39DB(c);
		addedColumns.roleSendDomain = await this.otsmail_40DB(c);
		addedColumns.threadKey = await this.otsmail_41DB(c);
		await this.otsmail_42DB(c);
		await this.otsmail_43DB(c);
		addedColumns.agent = await this.otsmail_44DB(c);
		await this.otsmail_45DB(c);
		await this.otsmail_46DB(c);
		await this.otsmail_47DB(c);
		await this.otsmail_48DB(c);
		await settingService.refresh(c);

		return c.json({ ok: true, addedColumns });
	},

	// otsmail 迁移：企业 SSO（OIDC）字段，后台界面可配
	async otsmail_6DB(c) {
		const columns = [
			`oidc_switch INTEGER NOT NULL DEFAULT 0`,
			`oidc_name TEXT NOT NULL DEFAULT 'SSO'`,
			`oidc_issuer TEXT NOT NULL DEFAULT ''`,
			`oidc_client_id TEXT NOT NULL DEFAULT ''`,
			`oidc_client_secret TEXT NOT NULL DEFAULT ''`,
			`oidc_scope TEXT NOT NULL DEFAULT 'openid profile email'`,
			`oidc_callback_url TEXT NOT NULL DEFAULT ''`
		];
		// 逐列执行：已存在的列跳过，不能让一条失败拖掉其余列
		for (const column of columns) {
			try {
				await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN ${column};`).run();
			} catch (e) {
				console.warn(`跳过字段：${e.message}`);
			}
		}
	},

	// otsmail 迁移：多 OIDC 服务商列表（JSON 数组，单条 oidc_* 字段保留兼容）
	async otsmail_12DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN oidc_providers TEXT NOT NULL DEFAULT '[]';`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	// otsmail 迁移：AI 助手改用 OpenAI 兼容接口（后台可配地址/Key/模型）
	async otsmail_13DB(c) {
		const columns = [
			`ai_base_url TEXT NOT NULL DEFAULT ''`,
			`ai_api_key TEXT NOT NULL DEFAULT ''`,
			`ai_model TEXT NOT NULL DEFAULT ''`
		];
		for (const column of columns) {
			try {
				await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN ${column};`).run();
			} catch (e) {
				console.warn(`跳过字段：${e.message}`);
			}
		}
	},

	// otsmail 迁移：邮件垃圾标记（未读 / 已删除 / 垃圾箱三个列表要用）
	// otsmail 迁移：Gmail 式收件分类（primary/social/promotion/updates/ads/spam）
	async otsmail_14DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE email ADD COLUMN category TEXT NOT NULL DEFAULT 'primary';`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}

		// 给升级前已有的邮件补一版粗分类，之后新邮件由 AI + 规则分类
		// SQL 是固定常量，分类值走 bind；不要再把变量拼进 SQL
		const rules = [
			['spam', `UPDATE email SET category = ? WHERE category = 'primary' AND spam = 1`],
			['social', `UPDATE email SET category = ? WHERE category = 'primary' AND (send_email LIKE '%facebook.%' OR send_email LIKE '%twitter.%' OR send_email LIKE '%linkedin.%' OR send_email LIKE '%instagram.%' OR send_email LIKE '%pinterest.%' OR send_email LIKE '%reddit.%' OR send_email LIKE '%slack.%')`],
			['promotion', `UPDATE email SET category = ? WHERE category = 'primary' AND (subject LIKE '%sale%' OR subject LIKE '%discount%' OR subject LIKE '%优惠%' OR subject LIKE '%促销%' OR subject LIKE '%折扣%' OR subject LIKE '%限时%')`],
			['updates', `UPDATE email SET category = ? WHERE category = 'primary' AND (subject LIKE '%verify%' OR subject LIKE '%security%' OR subject LIKE '%receipt%' OR subject LIKE '%invoice%' OR subject LIKE '%order%' OR subject LIKE '%验证码%' OR subject LIKE '%账单%' OR subject LIKE '%订单%')`],
			['ads', `UPDATE email SET category = ? WHERE category = 'primary' AND (subject LIKE '%广告%' OR subject LIKE '%推广%' OR subject LIKE '%sponsor%')`]
		];
		for (const [category, sql] of rules) {
			try {
				await c.env.db.prepare(sql).bind(category).run();
			} catch (e) {
				console.warn(`跳过分类回填：${e.message}`);
			}
		}
	},

	// otsmail 迁移：分类方式 off=本地规则 / auto=收信时 AI / manual=手动按钮触发 AI
	async otsmail_15DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN ai_classify_mode TEXT NOT NULL DEFAULT 'off';`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	// otsmail 迁移：站点副标题、聊天背景、密码登录强制两步验证
	async otsmail_16DB(c) {
		const columns = [
			`subtitle TEXT NOT NULL DEFAULT ''`,
			`chat_background TEXT`,
			`chat_opacity INTEGER NOT NULL DEFAULT 0.88`
		];
		for (const column of columns) {
			try {
				await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN ${column};`).run();
			} catch (e) {
				console.warn(`跳过字段：${e.message}`);
			}
		}
		try {
			await c.env.db.prepare(`ALTER TABLE user ADD COLUMN two_factor_required INTEGER NOT NULL DEFAULT 0;`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	// otsmail 迁移：邮件过滤规则（发件人/主题/收件人 → 分类）
	async otsmail_17DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN email_filters TEXT NOT NULL DEFAULT '[]';`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
		try {
			// 计数一次扫描该索引；否则每次 COUNT 都扫用户全部邮件
			await c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_counts ON email(user_id, is_del, type, spam, unread, category);`).run();
		} catch (e) {
			console.warn(`跳过索引：${e.message}`);
		}
	},

	// otsmail 迁移：写信/地址簿头像总开关（0 关闭，1 显示）
	async otsmail_18DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN show_avatar INTEGER NOT NULL DEFAULT 1;`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async otsmail_11DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE email ADD COLUMN spam INTEGER NOT NULL DEFAULT 0;`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},


	// otsmail 迁移：AI 助手权限点（默认身份全部授予，升级后老用户不会被 403 挡住）
	async otsmail_aiDB(c) {
		try {
			await c.env.db.prepare(`
        INSERT INTO perm (perm_id, name, perm_key, pid, type, sort) VALUES
        (61,'AI 助手', NULL, 0, 1, 5.2),
        (62,'AI 使用', 'ai:use', 61, 2, 0)`).run();
		} catch (e) {
			console.warn(`跳过数据：${e.message}`);
		}

		try {
			await c.env.db.prepare(`
        INSERT INTO role_perm (role_id, perm_id)
        SELECT role_id, 62 FROM role
        WHERE role_id NOT IN (SELECT role_id FROM role_perm WHERE perm_id = 62)`).run();
		} catch (e) {
			console.warn(`跳过数据：${e.message}`);
		}
	},

	// otsmail 迁移：个人设置（头像 + 两步验证）字段
	async otsmail_9DB(c) {
		const columns = [
			`avatar TEXT NOT NULL DEFAULT ''`,
			`two_factor_switch INTEGER NOT NULL DEFAULT 0`,
			`two_factor_secret TEXT NOT NULL DEFAULT ''`
		];
		for (const column of columns) {
			try {
				await c.env.db.prepare(`ALTER TABLE user ADD COLUMN ${column};`).run();
			} catch (e) {
				console.warn(`跳过字段：${e.message}`);
			}
		}
	},

	// otsmail 迁移：联系人（分组 + 备注），同一用户下 email 唯一
	async otsmail_7DB(c) {
		try {
			await c.env.db.batch([
				c.env.db.prepare(`CREATE TABLE IF NOT EXISTS contact (
					contact_id INTEGER PRIMARY KEY AUTOINCREMENT,
					user_id INTEGER NOT NULL,
					name TEXT NOT NULL DEFAULT '',
					email TEXT NOT NULL,
					group_name TEXT NOT NULL DEFAULT '默认',
					remark TEXT NOT NULL DEFAULT '',
					create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
					is_del INTEGER NOT NULL DEFAULT 0
				)`),
				c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_user_email ON contact(user_id, email)`),
				c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_contact_user_group ON contact(user_id, group_name, is_del)`)
			]);
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	// otsmail 迁移：MCP 授权——访问令牌表 + OAuth 客户端表
	async otsmail_10DB(c) {
		try {
			await c.env.db.batch([
				c.env.db.prepare(`CREATE TABLE IF NOT EXISTS mcp_token (
					token_id INTEGER PRIMARY KEY AUTOINCREMENT,
					user_id INTEGER NOT NULL,
					name TEXT NOT NULL DEFAULT '',
					token_prefix TEXT NOT NULL DEFAULT '',
					token_hash TEXT NOT NULL,
					client_id TEXT NOT NULL DEFAULT '',
					create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
					last_used_at DATETIME,
					revoked INTEGER NOT NULL DEFAULT 0
				)`),
				c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_mcp_token_hash ON mcp_token(token_hash)`),
				c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_mcp_token_user ON mcp_token(user_id)`),
				c.env.db.prepare(`CREATE TABLE IF NOT EXISTS mcp_client (
					client_id TEXT PRIMARY KEY,
					client_secret_hash TEXT NOT NULL,
					name TEXT NOT NULL DEFAULT '',
					user_id INTEGER NOT NULL DEFAULT 0,
					create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
					revoked INTEGER NOT NULL DEFAULT 0
				)`),
				c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_mcp_client_user ON mcp_client(user_id)`)
			]);
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	// otsmail 迁移：管理员可配的 DeepL API key（存 setting，前端设置页可填）
	async otsmail_2DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN deepl_key TEXT NOT NULL DEFAULT '';`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	// otsmail 迁移：Webhook + 自动清理 字段 + 性能索引（移植自 maillab/cloud-mail v3.2.0）
	async otsmail_3DB(c) {
		try {
			await c.env.db.batch([
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN webhook_url TEXT NOT NULL DEFAULT '';`),
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN webhook_status INTEGER NOT NULL DEFAULT 1;`),
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN webhook_retry INTEGER NOT NULL DEFAULT 0;`),
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN webhook_secret TEXT NOT NULL DEFAULT '';`),
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN auto_clean_days INTEGER NOT NULL DEFAULT 0;`),
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN auto_clean_exclude TEXT NOT NULL DEFAULT '';`),
				c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_create_time ON email(create_time)`),
				c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_attachments_email_type ON attachments(email_id, type)`),
				c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_role_perm_role ON role_perm(role_id)`),
				c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_oauth_user_id ON oauth(user_id)`)
			]);
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	// otsmail 迁移：T-04 列表性能复合索引（对齐上游 a8c9ae3，mail list/latest 查询路径）
async otsmail_4DB(c) {
	try {
		await c.env.db.batch([
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_list_user ON email(user_id, type, is_del, email_id)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_list_account ON email(user_id, account_id, type, is_del, email_id)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_star_user_email ON star(user_id, email_id)`),
			// 列表按 email_id 批量查 star；没有这个索引时每封邮件都会扫整张 star 表
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_star_email_user ON star(email_id, user_id)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_name_nocase ON email(name COLLATE NOCASE)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_subject_nocase ON email(subject COLLATE NOCASE)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_to_email_nocase ON email(to_email COLLATE NOCASE)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_send_email_nocase ON email(send_email COLLATE NOCASE)`)
		]);
	} catch (e) {
		console.warn(`跳过字段：${e.message}`);
	}
},

// otsmail 迁移：列表页 / latestEmail 复合索引（email_id 直接跟在筛选列之后，才能走索引倒序）
// 与 otsmail_4DB 的 idx_email_list_user / idx_email_list_account 同目的，但历史库从没跑过 otsmail_4DB，
// 这里用新名字补齐；init() 与 /init/migrate 都调用同一个方法，新库老库走同一条路径。
async otsmail_35DB(c) {
	try {
		await c.env.db.batch([
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_box_latest ON email(user_id, is_del, type, spam, email_id)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_acct_latest ON email(user_id, account_id, is_del, type, spam, email_id)`)
		]);
	} catch (e) {
		console.warn(`跳过索引：${e.message}`);
	}
},

	// otsmail 迁移：email_count 增加四个总数（收件箱 / 已发送 / 已删除 / 垃圾）
	// 目的：/email/counts 与列表 total 不再对 email 全表 SUM/COUNT，只读计数表一行。
	// 顺序固定为「加列 → 重建触发器 → 绝对回填」：回填是 UPDATE 覆盖写，
	// 触发器即使已经计入也不会双算；反过来先回填再换触发器会漏掉中间发生的变更。
	// init()（新库）与 /init/migrate（老库）都调用本方法，两条路走同一份逻辑。
	async otsmail_36DB(c) {
		const added = await ensureColumns(c, 'email_count', [
			{ name: 'inbox_total', ddl: `inbox_total INTEGER NOT NULL DEFAULT 0` },
			{ name: 'sent_total', ddl: `sent_total INTEGER NOT NULL DEFAULT 0` },
			{ name: 'deleted_total', ddl: `deleted_total INTEGER NOT NULL DEFAULT 0` },
			{ name: 'spam_total', ddl: `spam_total INTEGER NOT NULL DEFAULT 0` }
		]);

		// 与列表页 where 严格同口径（不看 unread）：
		//   inbox_total   is_del=0 AND type=0 AND spam=0
		//   sent_total    is_del=0 AND spam=0 AND type=1
		//   deleted_total is_del=1
		//   spam_total    is_del=0 AND type=0 AND spam=1
		const hit = {
			inbox_total: row => `${row}.is_del=0 AND ${row}.type=0 AND ${row}.spam=0`,
			sent_total: row => `${row}.is_del=0 AND ${row}.spam=0 AND ${row}.type=1`,
			deleted_total: row => `${row}.is_del=1`,
			spam_total: row => `${row}.is_del=0 AND ${row}.type=0 AND ${row}.spam=1`
		};
		const one = (col, row) => `CASE WHEN ${hit[col](row)} THEN 1 ELSE 0 END`;
		const delta = col => `MAX(0, ${col} - ${one(col, 'OLD')} + ${one(col, 'NEW')})`;

		const add = key => `
			MAX(0, ${key} - CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.unread=0 THEN 1 ELSE 0 END
				+ CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.unread=0 THEN 1 ELSE 0 END)`;
		const sent = key => `
			MAX(0, ${key} - CASE WHEN OLD.is_del=0 AND OLD.spam=0 AND OLD.type=1 THEN 1 ELSE 0 END
				+ CASE WHEN NEW.is_del=0 AND NEW.spam=0 AND NEW.type=1 THEN 1 ELSE 0 END)`;
		const deleted = key => `
			MAX(0, ${key} - CASE WHEN OLD.is_del=1 THEN 1 ELSE 0 END
				+ CASE WHEN NEW.is_del=1 THEN 1 ELSE 0 END)`;
		const spam = key => `
			MAX(0, ${key} - CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=1 AND OLD.unread=0 THEN 1 ELSE 0 END
				+ CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=1 AND NEW.unread=0 THEN 1 ELSE 0 END)`;
		const cat = (key, name) => `
			MAX(0, ${key} - CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=0 AND OLD.unread=0 AND OLD.category='${name}' THEN 1 ELSE 0 END
				+ CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=0 AND NEW.unread=0 AND NEW.category='${name}' THEN 1 ELSE 0 END)`;

		await c.env.db.batch([
			c.env.db.prepare(`DROP TRIGGER IF EXISTS email_count_ai;`),
			c.env.db.prepare(`DROP TRIGGER IF EXISTS email_count_au;`),
			c.env.db.prepare(`DROP TRIGGER IF EXISTS email_count_ad;`),
			c.env.db.prepare(`CREATE TRIGGER email_count_ai AFTER INSERT ON email BEGIN
				INSERT INTO email_count (user_id,account_id,inbox,sent,deleted,spam,primary_c,social,promotion,updates,important,ads,inbox_total,sent_total,deleted_total,spam_total)
				VALUES (NEW.user_id,NEW.account_id,
					CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.unread=0 THEN 1 ELSE 0 END,
					CASE WHEN NEW.is_del=0 AND NEW.spam=0 AND NEW.type=1 THEN 1 ELSE 0 END,
					CASE WHEN NEW.is_del=1 THEN 1 ELSE 0 END,
					CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=1 AND NEW.unread=0 THEN 1 ELSE 0 END,
					CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=0 AND NEW.unread=0 AND NEW.category='primary' THEN 1 ELSE 0 END,
					CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=0 AND NEW.unread=0 AND NEW.category='social' THEN 1 ELSE 0 END,
					CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=0 AND NEW.unread=0 AND NEW.category='promotion' THEN 1 ELSE 0 END,
					CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=0 AND NEW.unread=0 AND NEW.category='updates' THEN 1 ELSE 0 END,
					CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=0 AND NEW.unread=0 AND NEW.category='important' THEN 1 ELSE 0 END,
					CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=0 AND NEW.unread=0 AND NEW.category='ads' THEN 1 ELSE 0 END,
					${one('inbox_total', 'NEW')}, ${one('sent_total', 'NEW')}, ${one('deleted_total', 'NEW')}, ${one('spam_total', 'NEW')})
				ON CONFLICT(user_id,account_id) DO UPDATE SET
					inbox=email_count.inbox+excluded.inbox, sent=email_count.sent+excluded.sent, deleted=email_count.deleted+excluded.deleted,
					spam=email_count.spam+excluded.spam, primary_c=email_count.primary_c+excluded.primary_c, social=email_count.social+excluded.social,
					promotion=email_count.promotion+excluded.promotion, updates=email_count.updates+excluded.updates, important=email_count.important+excluded.important, ads=email_count.ads+excluded.ads,
					inbox_total=email_count.inbox_total+excluded.inbox_total, sent_total=email_count.sent_total+excluded.sent_total,
					deleted_total=email_count.deleted_total+excluded.deleted_total, spam_total=email_count.spam_total+excluded.spam_total;
			END;`),
			c.env.db.prepare(`CREATE TRIGGER email_count_au AFTER UPDATE ON email BEGIN
				UPDATE email_count SET
					inbox=${add('inbox')}, sent=${sent('sent')}, deleted=${deleted('deleted')}, spam=${spam('spam')},
					primary_c=${cat('primary_c','primary')}, social=${cat('social','social')}, promotion=${cat('promotion','promotion')},
					updates=${cat('updates','updates')}, important=${cat('important','important')}, ads=${cat('ads','ads')},
					inbox_total=${delta('inbox_total')}, sent_total=${delta('sent_total')},
					deleted_total=${delta('deleted_total')}, spam_total=${delta('spam_total')}
				WHERE user_id=OLD.user_id AND account_id=OLD.account_id;
			END;`),
			c.env.db.prepare(`CREATE TRIGGER email_count_ad AFTER DELETE ON email BEGIN
				UPDATE email_count SET
					inbox=MAX(0,inbox-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.unread=0 THEN 1 ELSE 0 END)),
					sent=MAX(0,sent-(CASE WHEN OLD.is_del=0 AND OLD.spam=0 AND OLD.type=1 THEN 1 ELSE 0 END)),
					deleted=MAX(0,deleted-(CASE WHEN OLD.is_del=1 THEN 1 ELSE 0 END)),
					spam=MAX(0,spam-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=1 AND OLD.unread=0 THEN 1 ELSE 0 END)),
					primary_c=MAX(0,primary_c-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=0 AND OLD.unread=0 AND OLD.category='primary' THEN 1 ELSE 0 END)),
					social=MAX(0,social-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=0 AND OLD.unread=0 AND OLD.category='social' THEN 1 ELSE 0 END)),
					promotion=MAX(0,promotion-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=0 AND OLD.unread=0 AND OLD.category='promotion' THEN 1 ELSE 0 END)),
					updates=MAX(0,updates-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=0 AND OLD.unread=0 AND OLD.category='updates' THEN 1 ELSE 0 END)),
					important=MAX(0,important-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=0 AND OLD.unread=0 AND OLD.category='important' THEN 1 ELSE 0 END)),
					ads=MAX(0,ads-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=0 AND OLD.unread=0 AND OLD.category='ads' THEN 1 ELSE 0 END)),
					inbox_total=MAX(0,inbox_total-(${one('inbox_total', 'OLD')})),
					sent_total=MAX(0,sent_total-(${one('sent_total', 'OLD')})),
					deleted_total=MAX(0,deleted_total-(${one('deleted_total', 'OLD')})),
					spam_total=MAX(0,spam_total-(${one('spam_total', 'OLD')}))
				WHERE user_id=OLD.user_id AND account_id=OLD.account_id;
			END;`)
		]);

		// 绝对回填：只 UPDATE 四个新列，不动旧列，也不会触发 email 表触发器
		await c.env.db.prepare(`UPDATE email_count SET
			inbox_total=(SELECT COUNT(*) FROM email e WHERE e.user_id=email_count.user_id AND e.account_id=email_count.account_id AND e.is_del=0 AND e.type=0 AND e.spam=0),
			sent_total=(SELECT COUNT(*) FROM email e WHERE e.user_id=email_count.user_id AND e.account_id=email_count.account_id AND e.is_del=0 AND e.spam=0 AND e.type=1),
			deleted_total=(SELECT COUNT(*) FROM email e WHERE e.user_id=email_count.user_id AND e.account_id=email_count.account_id AND e.is_del=1),
			spam_total=(SELECT COUNT(*) FROM email e WHERE e.user_id=email_count.user_id AND e.account_id=email_count.account_id AND e.is_del=0 AND e.type=0 AND e.spam=1)`).run();

		return added;
	},

	// otsmail 迁移：会话表 user_session（KV 会话镜像，阶段一双写用）
	// 与 migrations/2026-11-12-04-user-session.sql 同一份 DDL，init() 与 /init/migrate 都会执行。
	async otsmail_37DB(c) {
		await c.env.db.batch([
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS user_session (
				user_id INTEGER NOT NULL,
				token TEXT NOT NULL,
				ip TEXT NOT NULL DEFAULT '',
				browser TEXT NOT NULL DEFAULT '',
				os TEXT NOT NULL DEFAULT '',
				device TEXT NOT NULL DEFAULT '',
				time TEXT NOT NULL DEFAULT '',
				active_time TEXT NOT NULL DEFAULT '',
				PRIMARY KEY (user_id, token)
			)`),
			c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_user_session_token ON user_session(token)`)
		]);
	},

	// otsmail 迁移：一次性备用码 + 两步验证审计 + 重新绑定的暂存密钥
	async otsmail_38DB(c) {
		const added = await ensureColumns(c, 'user', [
			{ name: 'two_factor_pending_secret', ddl: `two_factor_pending_secret TEXT NOT NULL DEFAULT ''` }
		]);
		await c.env.db.batch([
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS backup_code (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				user_id INTEGER NOT NULL,
				code_hash TEXT NOT NULL,
				batch_id TEXT NOT NULL,
				used INTEGER NOT NULL DEFAULT 0,
				created_at TEXT NOT NULL,
				used_at TEXT,
				used_ip TEXT,
				used_ua TEXT
			)`),
			c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS uk_backup_code_user_hash ON backup_code(user_id, code_hash)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_backup_code_user ON backup_code(user_id, used)`),
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS two_factor_audit (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				user_id INTEGER NOT NULL,
				action TEXT NOT NULL,
				detail TEXT NOT NULL DEFAULT '',
				ip TEXT NOT NULL DEFAULT '',
				ua TEXT NOT NULL DEFAULT '',
				created_at TEXT NOT NULL
			)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_2fa_audit_user ON two_factor_audit(user_id, id)`)
		]);
		return added;
	},

	// otsmail 迁移：多渠道发信——邮件记录渠道 + 设置存渠道配置 + 每渠道周期用量
	async otsmail_39DB(c) {
		const emailAdded = await ensureColumns(c, 'email', [
			{ name: 'send_provider', ddl: `send_provider TEXT NOT NULL DEFAULT ''` }
		]);
		const settingAdded = await ensureColumns(c, 'setting', [
			{ name: 'sender_providers', ddl: `sender_providers TEXT NOT NULL DEFAULT '{}'` }
		]);
		await c.env.db.batch([
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS send_quota (
				provider TEXT NOT NULL,
				period TEXT NOT NULL,
				used INTEGER NOT NULL DEFAULT 0,
				updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
				PRIMARY KEY (provider, period)
			)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_send_quota_period ON send_quota(period)`)
		]);
		return { email: emailAdded, setting: settingAdded };
	},

	// otsmail 迁移：权限身份新增「发送域名」，限制用户组可用的发件域名
	async otsmail_40DB(c) {
		return await ensureColumns(c, 'role', [
			{ name: 'send_domain', ddl: `send_domain TEXT DEFAULT ''` }
		]);
	},

// otsmail 迁移：oauth 表新增 provider 列（v1.4，区分 github/google/linuxdo 防跨平台撞号）
async otsmail_5DB(c) {
	try {
		await c.env.db.batch([
			c.env.db.prepare(`ALTER TABLE oauth ADD COLUMN provider text`),
			c.env.db.prepare(`UPDATE oauth SET provider = 'linuxdo' WHERE provider IS NULL`),
			c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_oauth_provider_user ON oauth(provider, oauth_user_id)`)
		]);
	} catch (e) {
		console.warn(`跳过字段：${e.message}`);
	}
},

// otsmail 迁移：邮件翻译缓存表
	async otsmail_1DB(c) {
		try {
			await c.env.db.batch([
				c.env.db.prepare(`CREATE TABLE IF NOT EXISTS email_translation (
					email_id INTEGER NOT NULL,
					target_lang TEXT NOT NULL,
					user_id INTEGER NOT NULL,
					translated_subject TEXT NOT NULL,
					translated_content TEXT NOT NULL,
					source_lang TEXT,
					model TEXT NOT NULL,
					create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
					PRIMARY KEY (email_id, target_lang)
				)`),
				c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_translation_user ON email_translation (user_id)`),
				c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_translation_email ON email_translation (email_id)`)
			]);
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async v3_1DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN sync_delete INTEGER NOT NULL DEFAULT 1;`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async v3_0DB(c) {
		try {
			await c.env.db.batch([
				await c.env.db.prepare(`ALTER TABLE email ADD COLUMN code TEXT NOT NULL DEFAULT '';`),
				await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN ai_code INTEGER NOT NULL DEFAULT 1;`),
				await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN ai_code_filter TEXT NOT NULL DEFAULT '';`)
			]);
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}

		try {
			await c.env.db.batch([
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN black_subject TEXT NOT NULL DEFAULT '';`),
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN black_content TEXT NOT NULL DEFAULT '';`),
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN black_from TEXT NOT NULL DEFAULT '';`)
			]);
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}

	},

	async v2_9DB(c) {
		try {
			await c.env.db.prepare(`UPDATE setting SET auto_refresh = 5 WHERE auto_refresh = 1;`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async v2_8DB(c) {
		try {
			await c.env.db.batch([
				c.env.db.prepare(`ALTER TABLE account ADD COLUMN sort INTEGER NOT NULL DEFAULT 0;`)
			]);
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async v2_7DB(c) {
		try {
			await c.env.db.batch([
				c.env.db.prepare(`ALTER TABLE setting RENAME COLUMN auto_refresh_time TO auto_refresh;`)
			]);
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async v2_6DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE account ADD COLUMN all_receive INTEGER NOT NULL DEFAULT 0;`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async v2_5DB(c) {

		try {
			await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN email_prefix_filter text NOT NULL DEFAULT '';`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}

		try {
			await c.env.db.batch([
				c.env.db.prepare(`ALTER TABLE email ADD COLUMN unread INTEGER NOT NULL DEFAULT 0;`),
				c.env.db.prepare(`UPDATE email SET unread = 1;`)
			]);
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}

	},

	async v2_4DB(c) {
		try {
			await c.env.db.prepare(`
				CREATE TABLE IF NOT EXISTS oauth (
					oauth_id INTEGER PRIMARY KEY AUTOINCREMENT,
					oauth_user_id TEXT,
					username TEXT,
					name TEXT,
					avatar TEXT,
					active INTEGER,
					trust_level INTEGER,
					silenced INTEGER,
					create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
					platform INTEGER NOT NULL DEFAULT 0,
					user_id INTEGER NOT NULL DEFAULT 0
				)
			`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}

		try {
			await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN min_email_prefix INTEGER NOT NULL DEFAULT 1;`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}

	},

	async v2_3DB(c) {
		try {
			await c.env.db.batch([
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN force_path_style	INTEGER NOT NULL DEFAULT 1;`),
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN custom_domain TEXT NOT NULL DEFAULT '';`),
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN tg_msg_to TEXT NOT NULL DEFAULT 'show';`),
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN tg_msg_from TEXT NOT NULL DEFAULT 'only-name';`)
			]);
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}

		try {
			await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN tg_msg_text TEXT NOT NULL DEFAULT 'show';`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}

	},

	async v2DB(c) {
		try {
			await c.env.db.batch([
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN bucket TEXT NOT NULL DEFAULT '';`),
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN region TEXT NOT NULL DEFAULT '';`),
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN endpoint TEXT NOT NULL DEFAULT '';`),
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN s3_access_key TEXT NOT NULL DEFAULT '';`),
				c.env.db.prepare(`ALTER TABLE setting ADD COLUMN s3_secret_key TEXT NOT NULL DEFAULT '';`),
				c.env.db.prepare(`DELETE FROM perm WHERE perm_key = 'setting:clean'`)
			]);
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async v1_7DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN login_domain INTEGER NOT NULL DEFAULT 0;`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async v1_6DB(c) {

		const noticeContent = '本项目仅供学习交流，禁止用于违法业务\n' +
			'<br>\n' +
			'请遵守当地法规，作者不承担任何法律责任'

		const ADD_COLUMN_SQL_LIST = [
			`ALTER TABLE setting ADD COLUMN reg_verify_count INTEGER NOT NULL DEFAULT 1;`,
			`ALTER TABLE setting ADD COLUMN add_verify_count INTEGER NOT NULL DEFAULT 1;`,
			`CREATE TABLE IF NOT EXISTS verify_record (
				vr_id INTEGER PRIMARY KEY AUTOINCREMENT,
				ip TEXT NOT NULL DEFAULT '',
				count INTEGER NOT NULL DEFAULT 1,
				type INTEGER NOT NULL DEFAULT 0,
				update_time DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
			`ALTER TABLE setting ADD COLUMN notice_title TEXT NOT NULL DEFAULT 'Cloud Mail';`,
			`ALTER TABLE setting ADD COLUMN notice_content TEXT NOT NULL DEFAULT '';`,
			`ALTER TABLE setting ADD COLUMN notice_type TEXT NOT NULL DEFAULT 'none';`,
			`ALTER TABLE setting ADD COLUMN notice_duration INTEGER NOT NULL DEFAULT 0;`,
			`ALTER TABLE setting ADD COLUMN notice_offset INTEGER NOT NULL DEFAULT 0;`,
			`ALTER TABLE setting ADD COLUMN notice_position TEXT NOT NULL DEFAULT 'top-right';`,
			`ALTER TABLE setting ADD COLUMN notice_width INTEGER NOT NULL DEFAULT 340;`,
			`ALTER TABLE setting ADD COLUMN notice INTEGER NOT NULL DEFAULT 0;`,
			`ALTER TABLE setting ADD COLUMN no_recipient INTEGER NOT NULL DEFAULT 1;`,
			`UPDATE role SET avail_domain = '' WHERE role.avail_domain LIKE '@%';`,
			`CREATE INDEX IF NOT EXISTS idx_email_user_id_account_id ON email(user_id, account_id);`
		];

		const promises = ADD_COLUMN_SQL_LIST.map(async (sql) => {
			try {
				await c.env.db.prepare(sql).run();
			} catch (e) {
				console.warn(`跳过字段：${e.message}`);
			}
		});

		await Promise.all(promises);
		await c.env.db.prepare(`UPDATE setting SET notice_content = ? WHERE notice_content = '';`).bind(noticeContent).run();
		try {
			await c.env.db.batch([
				c.env.db.prepare(`DROP INDEX IF EXISTS idx_account_email`),
				c.env.db.prepare(`DROP INDEX IF EXISTS idx_user_email`),
				c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_account_email_nocase ON account (email COLLATE NOCASE)`),
				c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_user_email_nocase ON user (email COLLATE NOCASE)`)
			]);
		} catch (e) {
			console.warn(e.message)
		}

	},

	async v1_5DB(c) {
		await c.env.db.prepare(`UPDATE perm SET perm_key = 'all-email:query' WHERE perm_key = 'sys-email:query'`).run();
		await c.env.db.prepare(`UPDATE perm SET perm_key = 'all-email:delete' WHERE perm_key = 'sys-email:delete'`).run();
		try {
			await c.env.db.prepare(`ALTER TABLE role ADD COLUMN avail_domain TEXT NOT NULL DEFAULT ''`).run();
		} catch (e) {
			console.warn(`跳过字段添加：${e.message}`);
		}
	},

	async v1_4DB(c) {
		await c.env.db.prepare(`
      CREATE TABLE IF NOT EXISTS reg_key (
				rege_key_id INTEGER PRIMARY KEY AUTOINCREMENT,
				code TEXT NOT NULL COLLATE NOCASE DEFAULT '',
				count INTEGER NOT NULL DEFAULT 0,
				role_id INTEGER NOT NULL DEFAULT 0,
				user_id INTEGER NOT NULL DEFAULT 0,
				expire_time DATETIME,
				create_time DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `).run();

		// 添加不区分大小写的唯一索引
		try {
			await c.env.db.prepare(`
				CREATE UNIQUE INDEX IF NOT EXISTS idx_setting_code ON reg_key(code COLLATE NOCASE)
			`).run();
		} catch (e) {
			console.warn(`跳过创建索引：${e.message}`);
		}


		try {
			await c.env.db.prepare(`
        INSERT INTO perm (perm_id, name, perm_key, pid, type, sort) VALUES
        (33,'注册密钥', NULL, 0, 1, 5.1),
        (34,'密钥查看', 'reg-key:query', 33, 2, 0),
        (35,'密钥添加', 'reg-key:add', 33, 2, 1),
        (36,'密钥删除', 'reg-key:delete', 33, 2, 2)`).run();
		} catch (e) {
			console.warn(`跳过数据：${e.message}`);
		}

		const ADD_COLUMN_SQL_LIST = [
			`ALTER TABLE setting ADD COLUMN reg_key INTEGER NOT NULL DEFAULT 1;`,
			`ALTER TABLE role ADD COLUMN ban_email TEXT NOT NULL DEFAULT '';`,
			`ALTER TABLE role ADD COLUMN ban_email_type INTEGER NOT NULL DEFAULT 0;`,
			`ALTER TABLE user ADD COLUMN reg_key_id INTEGER NOT NULL DEFAULT 0;`
		];

		const promises = ADD_COLUMN_SQL_LIST.map(async (sql) => {
			try {
				await c.env.db.prepare(sql).run();
			} catch (e) {
				console.warn(`跳过字段添加：${e.message}`);
			}
		});

		await Promise.all(promises);

	},

	async v1_3_1DB(c) {
		await c.env.db.prepare(`UPDATE email SET name = SUBSTR(send_email, 1, INSTR(send_email, '@') - 1) WHERE (name IS NULL OR name = '') AND type = ${emailConst.type.RECEIVE}`).run();
	},

	async v1_3DB(c) {

		const ADD_COLUMN_SQL_LIST = [
			`ALTER TABLE setting ADD COLUMN tg_bot_token TEXT NOT NULL DEFAULT '';`,
			`ALTER TABLE setting ADD COLUMN tg_chat_id TEXT NOT NULL DEFAULT '';`,
			`ALTER TABLE setting ADD COLUMN tg_bot_status INTEGER NOT NULL DEFAULT 1;`,
			`ALTER TABLE setting ADD COLUMN forward_email TEXT NOT NULL DEFAULT '';`,
			`ALTER TABLE setting ADD COLUMN forward_status INTEGER TIME NOT NULL DEFAULT 1;`,
			`ALTER TABLE setting ADD COLUMN rule_email TEXT NOT NULL DEFAULT '';`,
			`ALTER TABLE setting ADD COLUMN rule_type INTEGER NOT NULL DEFAULT 0;`
		];

		const promises = ADD_COLUMN_SQL_LIST.map(async (sql) => {
			try {
				await c.env.db.prepare(sql).run();
			} catch (e) {
				console.warn(`跳过字段添加：${e.message}`);
			}
		});

		await Promise.all(promises);

		const nameColumn = await c.env.db.prepare(`SELECT * FROM pragma_table_info('email') WHERE name = 'to_email' limit 1`).first();

		if (nameColumn) {
			return
		}

		const queryList = []

		queryList.push(c.env.db.prepare(`ALTER TABLE email ADD COLUMN to_email TEXT NOT NULL DEFAULT ''`));
		queryList.push(c.env.db.prepare(`ALTER TABLE email ADD COLUMN to_name TEXT NOT NULL DEFAULT ''`));
		queryList.push(c.env.db.prepare(`UPDATE email SET to_email = json_extract(recipient, '$[0].address'), to_name = json_extract(recipient, '$[0].name')`));

		await c.env.db.batch(queryList);

	},

	async v1_2DB(c){

		const ADD_COLUMN_SQL_LIST = [
			`ALTER TABLE email ADD COLUMN recipient TEXT NOT NULL DEFAULT '[]';`,
			`ALTER TABLE email ADD COLUMN cc TEXT NOT NULL DEFAULT '[]';`,
			`ALTER TABLE email ADD COLUMN bcc TEXT NOT NULL DEFAULT '[]';`,
			`ALTER TABLE email ADD COLUMN message_id TEXT NOT NULL DEFAULT '';`,
			`ALTER TABLE email ADD COLUMN in_reply_to TEXT NOT NULL DEFAULT '';`,
			`ALTER TABLE email ADD COLUMN relation TEXT NOT NULL DEFAULT '';`
		];

		const promises = ADD_COLUMN_SQL_LIST.map(async (sql) => {
			try {
				await c.env.db.prepare(sql).run();
			} catch (e) {
				console.warn(`跳过字段添加：${e.message}`);
			}
		});

		await Promise.all(promises);

		await this.receiveEmailToRecipient(c);
		await this.initAccountName(c);

		try {
			await c.env.db.prepare(`
        INSERT INTO perm (perm_id, name, perm_key, pid, type, sort) VALUES
        (31,'分析页', NULL, 0, 1, 2.1),
        (32,'数据查看', 'analysis:query', 31, 2, 1)`).run();
		} catch (e) {
			console.warn(`跳过数据：${e.message}`);
		}

	},

	async v1_1DB(c) {
		// 添加字段
		const ADD_COLUMN_SQL_LIST = [
			`ALTER TABLE email ADD COLUMN type INTEGER NOT NULL DEFAULT 0;`,
			`ALTER TABLE email ADD COLUMN status INTEGER NOT NULL DEFAULT 0;`,
			`ALTER TABLE email ADD COLUMN resend_email_id TEXT;`,
			`ALTER TABLE email ADD COLUMN message TEXT;`,

			`ALTER TABLE setting ADD COLUMN resend_tokens TEXT NOT NULL DEFAULT '{}';`,
			`ALTER TABLE setting ADD COLUMN send INTEGER NOT NULL DEFAULT 0;`,
			`ALTER TABLE setting ADD COLUMN r2_domain TEXT;`,
			`ALTER TABLE setting ADD COLUMN site_key TEXT;`,
			`ALTER TABLE setting ADD COLUMN secret_key TEXT;`,
			`ALTER TABLE setting ADD COLUMN background TEXT;`,
			`ALTER TABLE setting ADD COLUMN login_opacity INTEGER NOT NULL DEFAULT 0.90;`,

			`ALTER TABLE user ADD COLUMN create_ip TEXT;`,
			`ALTER TABLE user ADD COLUMN active_ip TEXT;`,
			`ALTER TABLE user ADD COLUMN os TEXT;`,
			`ALTER TABLE user ADD COLUMN browser TEXT;`,
			`ALTER TABLE user ADD COLUMN device TEXT;`,
			`ALTER TABLE user ADD COLUMN sort INTEGER NOT NULL DEFAULT 0;`,
			`ALTER TABLE user ADD COLUMN send_count INTEGER NOT NULL DEFAULT 0;`,

			`ALTER TABLE attachments ADD COLUMN status INTEGER NOT NULL DEFAULT 0;`,
			`ALTER TABLE attachments ADD COLUMN type INTEGER NOT NULL DEFAULT 0;`
		];

		const promises = ADD_COLUMN_SQL_LIST.map(async (sql) => {
			try {
				await c.env.db.prepare(sql).run();
			} catch (e) {
				console.warn(`跳过字段添加：${e.message}`);
			}
		});

		await Promise.all(promises);

		// 创建 perm 表并初始化
		await c.env.db.prepare(`
      CREATE TABLE IF NOT EXISTS perm (
        perm_id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        perm_key TEXT,
        pid INTEGER NOT NULL DEFAULT 0,
        type INTEGER NOT NULL DEFAULT 2,
        sort INTEGER
      )
    `).run();

		const {permTotal} = await c.env.db.prepare(`SELECT COUNT(*) as permTotal FROM perm`).first();

		if (permTotal === 0) {
			await c.env.db.prepare(`
        INSERT INTO perm (perm_id, name, perm_key, pid, type, sort) VALUES
        (1, '邮件', NULL, 0, 0, 0),
        (2, '邮件删除', 'email:delete', 1, 2, 1),
        (3, '邮件发送', 'email:send', 1, 2, 0),
        (4, '个人设置', '', 0, 1, 2),
        (5, '用户注销', 'my:delete', 4, 2, 0),
        (6, '用户信息', NULL, 0, 1, 3),
        (7, '用户查看', 'user:query', 6, 2, 0),
        (8, '密码修改', 'user:set-pwd', 6, 2, 2),
        (9, '状态修改', 'user:set-status', 6, 2, 3),
        (10, '权限修改', 'user:set-type', 6, 2, 4),
        (11, '用户删除', 'user:delete', 6, 2, 7),
        (12, '用户收藏', 'user:star', 6, 2, 5),
        (13, '权限控制', '', 0, 1, 5),
        (14, '身份查看', 'role:query', 13, 2, 0),
        (15, '身份修改', 'role:set', 13, 2, 1),
        (16, '身份删除', 'role:delete', 13, 2, 2),
        (17, '系统设置', '', 0, 1, 6),
        (18, '设置查看', 'setting:query', 17, 2, 0),
        (19, '设置修改', 'setting:set', 17, 2, 1),
        (21, '邮箱侧栏', '', 0, 0, 1),
        (22, '邮箱查看', 'account:query', 21, 2, 0),
        (23, '邮箱添加', 'account:add', 21, 2, 1),
        (24, '邮箱删除', 'account:delete', 21, 2, 2),
        (25, '用户添加', 'user:add', 6, 2, 1),
        (26, '发件重置', 'user:reset-send', 6, 2, 6),
        (27, '邮件列表', '', 0, 1, 4),
        (28, '邮件查看', 'all-email:query', 27, 2, 0),
        (29, '邮件删除', 'all-email:delete', 27, 2, 0),
				(30, '身份添加', 'role:add', 13, 2, -1)
      `).run();
		}

		await c.env.db.prepare(`UPDATE perm SET perm_key = 'setting:clean' WHERE perm_key = 'seting:clear'`).run();
		await c.env.db.prepare(`DELETE FROM perm WHERE perm_key = 'user:star'`).run();
		// 创建 role 表并插入默认身份
		await c.env.db.prepare(`
      CREATE TABLE IF NOT EXISTS role (
        role_id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        key TEXT,
        create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
        sort INTEGER DEFAULT 0,
        description TEXT,
        user_id INTEGER,
        is_default INTEGER DEFAULT 0,
        send_count INTEGER,
        send_type TEXT NOT NULL DEFAULT 'count',
        account_count INTEGER
      )
    `).run();

		const { roleCount } = await c.env.db.prepare(`SELECT COUNT(*) as roleCount FROM role`).first();
		if (roleCount === 0) {
			await c.env.db.prepare(`
        INSERT INTO role (
          role_id, name, key, create_time, sort, description, user_id, is_default, send_count, send_type, account_count
        ) VALUES (
          1, '普通用户', NULL, '0000-00-00 00:00:00', 0, '只有普通使用权限', 0, 1, NULL, 'ban', 10
        )
      `).run();
		}

		// 创建 role_perm 表并初始化数据
		await c.env.db.prepare(`
      CREATE TABLE IF NOT EXISTS role_perm (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        role_id INTEGER,
        perm_id INTEGER
      )
    `).run();

		const {rolePermCount} = await c.env.db.prepare(`SELECT COUNT(*) as rolePermCount FROM role_perm`).first();
		if (rolePermCount === 0) {
			await c.env.db.prepare(`
        INSERT INTO role_perm (id, role_id, perm_id) VALUES
          (100, 1, 2),
          (101, 1, 21),
          (102, 1, 22),
          (103, 1, 23),
          (104, 1, 24),
          (105, 1, 4),
          (106, 1, 5),
          (107, 1, 1),
          (108, 1, 3)
      `).run();
		}
	},

	async intDB(c) {
		// 初始化数据库表结构
		await c.env.db.prepare(`
		  CREATE TABLE IF NOT EXISTS email (
			email_id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
			send_email TEXT,
			name TEXT,
			account_id INTEGER NOT NULL,
			user_id INTEGER NOT NULL,
			subject TEXT,
			code TEXT NOT NULL DEFAULT '',
			auth_spf TEXT NOT NULL DEFAULT '',
			auth_dmarc TEXT NOT NULL DEFAULT '',
			otp_link TEXT NOT NULL DEFAULT '',
			content TEXT,
			text TEXT,
			create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
			is_del INTEGER DEFAULT 0 NOT NULL
		  )
		`).run();

		await c.env.db.prepare(`
		  CREATE TABLE IF NOT EXISTS star (
			star_id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL,
			email_id INTEGER NOT NULL,
			create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
		  )
		`).run();

		await c.env.db.prepare(`
		  CREATE TABLE IF NOT EXISTS attachments (
			att_id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL,
			email_id INTEGER NOT NULL,
			account_id INTEGER NOT NULL,
			key TEXT NOT NULL,
			filename TEXT,
			mime_type TEXT,
			size INTEGER,
			disposition TEXT,
			related TEXT,
			content_id TEXT,
			encoding TEXT,
			create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
		  )
		`).run();

		await c.env.db.prepare(`
		  CREATE TABLE IF NOT EXISTS user (
			user_id INTEGER PRIMARY KEY AUTOINCREMENT,
			email TEXT NOT NULL,
			type INTEGER DEFAULT 1 NOT NULL,
			password TEXT NOT NULL,
			salt TEXT NOT NULL,
			status INTEGER DEFAULT 0 NOT NULL,
			create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
			active_time DATETIME,
			is_del INTEGER DEFAULT 0 NOT NULL
		  )
		`).run();

		await c.env.db.prepare(`
		  CREATE TABLE IF NOT EXISTS account (
			account_id INTEGER PRIMARY KEY AUTOINCREMENT,
			email TEXT NOT NULL,
			status INTEGER DEFAULT 0 NOT NULL,
			latest_email_time DATETIME,
			create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
			user_id INTEGER NOT NULL,
			is_del INTEGER DEFAULT 0 NOT NULL
		  )
		`).run();

		await c.env.db.prepare(`
		  CREATE TABLE IF NOT EXISTS setting (
			register INTEGER NOT NULL,
			receive INTEGER NOT NULL,
			add_email INTEGER NOT NULL,
			many_email INTEGER NOT NULL,
			title TEXT NOT NULL,
			auto_refresh INTEGER NOT NULL,
			register_verify INTEGER NOT NULL,
			add_email_verify INTEGER NOT NULL
		  )
		`).run();

		try {
			await c.env.db.prepare(`
			  INSERT INTO setting (
				register, receive, add_email, many_email, title, auto_refresh, register_verify, add_email_verify
			  )
			  SELECT 0, 0, 0, 0, 'Cloud Mail', 0, 1, 1
			  WHERE NOT EXISTS (SELECT 1 FROM setting)
			`).run();
		} catch (e) {
			console.warn(e)
		}

	},

	async receiveEmailToRecipient(c) {

		const receiveEmailColumn = await c.env.db.prepare(`SELECT * FROM pragma_table_info('email') WHERE name = 'receive_email' limit 1`).first();

		if (!receiveEmailColumn) {
			return
		}

		const queryList = []
		const {results} = await c.env.db.prepare('SELECT receive_email,email_id FROM email').all();
		results.forEach(emailRow => {
			const recipient = {}
			recipient.address = emailRow.receive_email
			recipient.name = ''
			const recipientStr = JSON.stringify([recipient]);
			const sql = c.env.db.prepare('UPDATE email SET recipient = ? WHERE email_id = ?').bind(recipientStr,emailRow.email_id);
			queryList.push(sql)
		})

		queryList.push(c.env.db.prepare("ALTER TABLE email DROP COLUMN receive_email"));

		await c.env.db.batch(queryList);
	},


	async initAccountName(c) {

		const nameColumn = await c.env.db.prepare(`SELECT * FROM pragma_table_info('account') WHERE name = 'name' limit 1`).first();

		if (nameColumn) {
			return
		}

		const queryList = []

		queryList.push(c.env.db.prepare(`ALTER TABLE account ADD COLUMN name TEXT NOT NULL DEFAULT ''`));

		const {results} = await c.env.db.prepare(`SELECT account_id, email FROM account`).all();

		results.forEach(accountRow => {
			const name = emailUtils.getName(accountRow.email);
			const sql = c.env.db.prepare('UPDATE account SET name = ? WHERE account_id = ?').bind(name,accountRow.account_id);
			queryList.push(sql)
		})

		await c.env.db.batch(queryList);
		},
	// otsmail 19: AI 摘要方式（manual / auto）
	async otsmail_19DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN ai_summary_mode TEXT NOT NULL DEFAULT 'manual';`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async otsmail_21DB(c) {
		try {
			await Promise.all([
				c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_dedupe ON email(message_id, to_email, type, status)`).run(),
				c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_counts ON email(user_id, is_del, type, spam, unread, category)`).run(),
				c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_box_page ON email(user_id, is_del, type, spam, category, email_id)`).run(),
				c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_account_page ON email(user_id, account_id, is_del, type, spam, category, email_id)`).run()
			]);
		} catch (e) {
			console.warn(`index: ${e.message}`);
		}
	},

	async otsmail_22DB(c) {
		try {
			await c.env.db.prepare(`CREATE TABLE IF NOT EXISTS user_perm (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				user_id INTEGER NOT NULL,
				perm_id INTEGER NOT NULL,
				allow INTEGER NOT NULL DEFAULT 1
			);`).run();
			await c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_user_perm ON user_perm(user_id, perm_id);`).run();
		} catch (e) {
			console.warn(`user_perm: ${e.message}`);
		}
	},

	async otsmail_23DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE email ADD COLUMN auth_spf TEXT NOT NULL DEFAULT '';`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
		try {
			await c.env.db.prepare(`ALTER TABLE email ADD COLUMN auth_dmarc TEXT NOT NULL DEFAULT '';`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
		try {
			await c.env.db.prepare(`ALTER TABLE email ADD COLUMN otp_link TEXT NOT NULL DEFAULT '';`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async otsmail_24DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN tg_digest INTEGER NOT NULL DEFAULT 1;`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async otsmail_25DB(c) {
		for (const sql of [
			`ALTER TABLE email ADD COLUMN list_unsubscribe TEXT NOT NULL DEFAULT '';`,
			`ALTER TABLE email ADD COLUMN list_unsubscribe_post TEXT NOT NULL DEFAULT '';`
		]) {
			try {
				await c.env.db.prepare(sql).run();
			} catch (e) {
				console.warn(`跳过字段：${e.message}`);
			}
		}
	},

	async otsmail_26DB(c) {
		try {
			await c.env.db.prepare(`
				CREATE TABLE IF NOT EXISTS user_mail_rule (
					user_id INTEGER NOT NULL,
					sender TEXT NOT NULL,
					category TEXT NOT NULL DEFAULT 'primary',
					updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
					PRIMARY KEY (user_id, sender)
				);
			`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async otsmail_27DB(c) {
		try {
			await c.env.db.prepare(`
				CREATE TABLE IF NOT EXISTS user_mail_rule_kw (
					id INTEGER PRIMARY KEY AUTOINCREMENT,
					user_id INTEGER NOT NULL,
					sender TEXT NOT NULL,
					keyword TEXT NOT NULL,
					category TEXT NOT NULL DEFAULT 'primary',
					updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
					UNIQUE (user_id, sender, keyword)
				);
			`).run();
			await c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_mail_rule_kw_lookup ON user_mail_rule_kw(user_id, sender);`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async otsmail_28DB(c) {
		try {
			await c.env.db.batch([
				c.env.db.prepare(`CREATE TABLE IF NOT EXISTS push_device (
					push_device_id INTEGER PRIMARY KEY AUTOINCREMENT,
					user_id INTEGER NOT NULL,
					token TEXT NOT NULL,
					platform TEXT NOT NULL DEFAULT 'android',
					device_id TEXT NOT NULL DEFAULT '',
					app_version TEXT NOT NULL DEFAULT '',
					create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
					update_time DATETIME DEFAULT CURRENT_TIMESTAMP,
					last_error_at DATETIME
				)`),
				c.env.db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_push_device_token ON push_device(token)'),
				c.env.db.prepare('CREATE INDEX IF NOT EXISTS idx_push_device_user ON push_device(user_id, platform)')
			]);
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async otsmail_29DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN login_theme TEXT NOT NULL DEFAULT 'paper';`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	async otsmail_30DB(c) {
		const countSql = `
			INSERT OR REPLACE INTO email_count
			(user_id, account_id, inbox, sent, deleted, spam, primary_c, social, promotion, updates, important, ads)
			SELECT user_id, account_id,
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND unread=0 THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND spam=0 AND type=1 THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=1 THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=1 AND unread=0 THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=0 AND unread=0 AND category='primary' THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=0 AND unread=0 AND category='social' THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=0 AND unread=0 AND category='promotion' THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=0 AND unread=0 AND category='updates' THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=0 AND unread=0 AND category='important' THEN 1 ELSE 0 END),0),
				COALESCE(SUM(CASE WHEN is_del=0 AND type=0 AND spam=0 AND unread=0 AND category='ads' THEN 1 ELSE 0 END),0)
			FROM email GROUP BY user_id, account_id;`;
		const add = key => `
			MAX(0, ${key} - CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.unread=0 THEN 1 ELSE 0 END
				+ CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.unread=0 THEN 1 ELSE 0 END)`;
		const sent = key => `
			MAX(0, ${key} - CASE WHEN OLD.is_del=0 AND OLD.spam=0 AND OLD.type=1 THEN 1 ELSE 0 END
				+ CASE WHEN NEW.is_del=0 AND NEW.spam=0 AND NEW.type=1 THEN 1 ELSE 0 END)`;
		const deleted = key => `
			MAX(0, ${key} - CASE WHEN OLD.is_del=1 THEN 1 ELSE 0 END
				+ CASE WHEN NEW.is_del=1 THEN 1 ELSE 0 END)`;
		const spam = key => `
			MAX(0, ${key} - CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=1 AND OLD.unread=0 THEN 1 ELSE 0 END
				+ CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=1 AND NEW.unread=0 THEN 1 ELSE 0 END)`;
		const cat = (key, name) => `
			MAX(0, ${key} - CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=0 AND OLD.unread=0 AND OLD.category='${name}' THEN 1 ELSE 0 END
				+ CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=0 AND NEW.unread=0 AND NEW.category='${name}' THEN 1 ELSE 0 END)`;
		try {
			await c.env.db.prepare(`CREATE TABLE IF NOT EXISTS email_count (
				user_id INTEGER NOT NULL,
				account_id INTEGER NOT NULL,
				inbox INTEGER NOT NULL DEFAULT 0,
				sent INTEGER NOT NULL DEFAULT 0,
				deleted INTEGER NOT NULL DEFAULT 0,
				spam INTEGER NOT NULL DEFAULT 0,
				primary_c INTEGER NOT NULL DEFAULT 0,
				social INTEGER NOT NULL DEFAULT 0,
				promotion INTEGER NOT NULL DEFAULT 0,
				updates INTEGER NOT NULL DEFAULT 0,
				important INTEGER NOT NULL DEFAULT 0,
				ads INTEGER NOT NULL DEFAULT 0,
				PRIMARY KEY (user_id, account_id)
			);`).run();
			await c.env.db.batch([
				c.env.db.prepare(`DROP TRIGGER IF EXISTS email_count_ai;`),
				c.env.db.prepare(`DROP TRIGGER IF EXISTS email_count_au;`),
				c.env.db.prepare(`DROP TRIGGER IF EXISTS email_count_ad;`),
				c.env.db.prepare(`CREATE TRIGGER email_count_ai AFTER INSERT ON email BEGIN
					INSERT INTO email_count (user_id,account_id,inbox,sent,deleted,spam,primary_c,social,promotion,updates,important,ads)
					VALUES (NEW.user_id,NEW.account_id,
						CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.unread=0 THEN 1 ELSE 0 END,
						CASE WHEN NEW.is_del=0 AND NEW.spam=0 AND NEW.type=1 THEN 1 ELSE 0 END,
						CASE WHEN NEW.is_del=1 THEN 1 ELSE 0 END,
						CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=1 AND NEW.unread=0 THEN 1 ELSE 0 END,
						CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=0 AND NEW.unread=0 AND NEW.category='primary' THEN 1 ELSE 0 END,
						CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=0 AND NEW.unread=0 AND NEW.category='social' THEN 1 ELSE 0 END,
						CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=0 AND NEW.unread=0 AND NEW.category='promotion' THEN 1 ELSE 0 END,
						CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=0 AND NEW.unread=0 AND NEW.category='updates' THEN 1 ELSE 0 END,
						CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=0 AND NEW.unread=0 AND NEW.category='important' THEN 1 ELSE 0 END,
						CASE WHEN NEW.is_del=0 AND NEW.type=0 AND NEW.spam=0 AND NEW.unread=0 AND NEW.category='ads' THEN 1 ELSE 0 END)
					ON CONFLICT(user_id,account_id) DO UPDATE SET
						inbox=email_count.inbox+excluded.inbox, sent=email_count.sent+excluded.sent, deleted=email_count.deleted+excluded.deleted,
						spam=email_count.spam+excluded.spam, primary_c=email_count.primary_c+excluded.primary_c, social=email_count.social+excluded.social,
						promotion=email_count.promotion+excluded.promotion, updates=email_count.updates+excluded.updates, important=email_count.important+excluded.important, ads=email_count.ads+excluded.ads;
				END;`),
				c.env.db.prepare(`CREATE TRIGGER email_count_au AFTER UPDATE ON email BEGIN
					UPDATE email_count SET
						inbox=${add('inbox')}, sent=${sent('sent')}, deleted=${deleted('deleted')}, spam=${spam('spam')},
						primary_c=${cat('primary_c','primary')}, social=${cat('social','social')}, promotion=${cat('promotion','promotion')},
						updates=${cat('updates','updates')}, important=${cat('important','important')}, ads=${cat('ads','ads')}
					WHERE user_id=OLD.user_id AND account_id=OLD.account_id;
				END;`),
				c.env.db.prepare(`CREATE TRIGGER email_count_ad AFTER DELETE ON email BEGIN
					UPDATE email_count SET
						inbox=MAX(0,inbox-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.unread=0 THEN 1 ELSE 0 END)),
						sent=MAX(0,sent-(CASE WHEN OLD.is_del=0 AND OLD.spam=0 AND OLD.type=1 THEN 1 ELSE 0 END)),
						deleted=MAX(0,deleted-(CASE WHEN OLD.is_del=1 THEN 1 ELSE 0 END)),
						spam=MAX(0,spam-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=1 AND OLD.unread=0 THEN 1 ELSE 0 END)),
						primary_c=MAX(0,primary_c-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=0 AND OLD.unread=0 AND OLD.category='primary' THEN 1 ELSE 0 END)),
						social=MAX(0,social-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=0 AND OLD.unread=0 AND OLD.category='social' THEN 1 ELSE 0 END)),
						promotion=MAX(0,promotion-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=0 AND OLD.unread=0 AND OLD.category='promotion' THEN 1 ELSE 0 END)),
						updates=MAX(0,updates-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=0 AND OLD.unread=0 AND OLD.category='updates' THEN 1 ELSE 0 END)),
						important=MAX(0,important-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=0 AND OLD.unread=0 AND OLD.category='important' THEN 1 ELSE 0 END)),
						ads=MAX(0,ads-(CASE WHEN OLD.is_del=0 AND OLD.type=0 AND OLD.spam=0 AND OLD.unread=0 AND OLD.category='ads' THEN 1 ELSE 0 END))
					WHERE user_id=OLD.user_id AND account_id=OLD.account_id;
				END;`)
			]);
			const existing = await c.env.db.prepare('SELECT COUNT(*) AS total FROM email_count').get();
			if (!existing || Number(existing.total) === 0) await c.env.db.prepare(countSql).run();
		} catch (e) {
			console.warn(`跳过计数迁移：${e.message}`);
		}
	},

	async otsmail_31DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE user ADD COLUMN skin TEXT NOT NULL DEFAULT 'paper';`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

	// otsmail 迁移：辅助安全邮箱、关闭密码登录、找回密码与系统发信配置
	// 幂等：列已存在则跳过（PRAGMA 判断），真实失败直接抛出，不再被 catch 吞掉
	async otsmail_32DB(c) {
		const userAdded = await ensureColumns(c, 'user', [
			{ name: 'recovery_email', ddl: `recovery_email TEXT NOT NULL DEFAULT ''` },
			{ name: 'disable_password_login', ddl: `disable_password_login INTEGER NOT NULL DEFAULT 0` }
		]);

		const settingAdded = await ensureColumns(c, 'setting', [
			{ name: 'password_reset_switch', ddl: `password_reset_switch INTEGER NOT NULL DEFAULT 1` },
			{ name: 'system_sender_email', ddl: `system_sender_email TEXT NOT NULL DEFAULT ''` },
			{ name: 'password_reset_ip_limit', ddl: `password_reset_ip_limit INTEGER NOT NULL DEFAULT 3` },
			{ name: 'password_reset_user_limit', ddl: `password_reset_user_limit INTEGER NOT NULL DEFAULT 3` }
		]);

		return { user: userAdded, setting: settingAdded };
	},

	// otsmail 迁移：Passkey 通行密钥表（此前只存在于被 gitignore 的 dev/ 目录）
	// 幂等：建表/索引都用 IF NOT EXISTS，可对已有库重复执行
	async otsmail_33DB(c) {
		await c.env.db.prepare(`CREATE TABLE IF NOT EXISTS passkey (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL,
			credential_id TEXT NOT NULL,
			public_key TEXT NOT NULL,
			name TEXT DEFAULT 'Passkey',
			counter INTEGER DEFAULT 0,
			created_at TEXT DEFAULT CURRENT_TIMESTAMP
		);`).run();
		await c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_passkey_credential_id ON passkey (credential_id);`).run();
		await c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_passkey_user_id ON passkey (user_id);`).run();
	},

	// otsmail 迁移：Passkey 最后使用时间（登录验签成功时回写，历史凭据为 NULL）
	async otsmail_34DB(c) {
		return await ensureColumns(c, 'passkey', [
			{ name: 'last_used_at', ddl: `last_used_at TEXT` }
		]);
	},

	// otsmail 迁移：会话聚合字段、汇总表与索引
	// - idx_email_thread 供会话详情按 thread_key 取有序邮件（窄索引查询）
	// - thread_summary 是会话列表唯一数据源，按 (user_id, latest_time) 索引取一页
	// - 上一版为「读取时聚合」准备的覆盖索引不再需要，直接删掉，减少每封收信的索引写入
	// 历史数据分批回填：先补 thread_key，再按会话建汇总；没回填到的会话不显示，
	// 但邮件在「按邮件」视图仍然可见
	async otsmail_41DB(c) {
		const added = await ensureColumns(c, 'email', [
			{ name: 'thread_key', ddl: `thread_key TEXT NOT NULL DEFAULT ''` }
		]);
		await c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_thread ON email(user_id, thread_key, email_id);`).run();
		await c.env.db.prepare(`DROP INDEX IF EXISTS idx_email_thread_page;`).run();
		await c.env.db.prepare(`
			CREATE TABLE IF NOT EXISTS thread_summary (
				user_id INTEGER NOT NULL,
				thread_key TEXT NOT NULL,
				email_count INTEGER NOT NULL DEFAULT 0,
				unread_count INTEGER NOT NULL DEFAULT 0,
				latest_email_id INTEGER NOT NULL DEFAULT 0,
				latest_time DATETIME,
				subject TEXT DEFAULT '',
				name TEXT DEFAULT '',
				send_email TEXT DEFAULT '',
				category TEXT DEFAULT 'primary',
				status INTEGER DEFAULT 0,
				type INTEGER DEFAULT 0,
				PRIMARY KEY (user_id, thread_key)
			);
		`).run();
		await c.env.db.prepare(`
			CREATE INDEX IF NOT EXISTS idx_thread_summary_latest
			ON thread_summary(user_id, latest_time DESC, latest_email_id DESC);
		`).run();

		const result = { added, threadKeys: 0, threads: 0 };
		try {
			// 分批：一次迁移最多补 5000 个 thread_key、1000 个会话；
			// 剩余部分由 /email/threads 的后台 warmup 继续补
			result.threadKeys = await backfillThreadKeys(c, null, 5000);
			result.threads = await backfillThreadSummaries(c, null, 1000);
		} catch (e) {
			console.warn(`会话历史回填中断：${e.message}`);
		}
		return result;
	},

	// otsmail 迁移：网页端分享与文件柜
	// - share：整封邮件 / 单个附件 / 文件柜文件的分享记录，token 为链接凭证，code 为取件码
	// - user_file：文件柜里单独上传的文件，邮件附件仍复用 attachments 表
	// - 附件柜按 user_id + type 取附件，补一条窄索引避免全表扫描
	async otsmail_42DB(c) {
		await c.env.db.prepare(`
			CREATE TABLE IF NOT EXISTS share (
				share_id INTEGER PRIMARY KEY AUTOINCREMENT,
				user_id INTEGER NOT NULL,
				token TEXT NOT NULL,
				kind INTEGER NOT NULL DEFAULT 0,
				email_id INTEGER NOT NULL DEFAULT 0,
				att_id INTEGER NOT NULL DEFAULT 0,
				file_id INTEGER NOT NULL DEFAULT 0,
				title TEXT NOT NULL DEFAULT '',
				code TEXT NOT NULL DEFAULT '',
				password_hash TEXT NOT NULL DEFAULT '',
				password_salt TEXT NOT NULL DEFAULT '',
				expire_time DATETIME,
				allow_download INTEGER NOT NULL DEFAULT 1,
				view_count INTEGER NOT NULL DEFAULT 0,
				download_count INTEGER NOT NULL DEFAULT 0,
				status INTEGER NOT NULL DEFAULT 1,
				create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
			);
		`).run();
		await c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_share_token ON share(token);`).run();
		await c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_share_user ON share(user_id, share_id);`).run();
		// 空取件码不参与唯一约束；生成时仍会先查重，避免撞码
		await c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_share_code ON share(code) WHERE code <> '';`).run();
		await c.env.db.prepare(`
			CREATE TABLE IF NOT EXISTS user_file (
				file_id INTEGER PRIMARY KEY AUTOINCREMENT,
				user_id INTEGER NOT NULL,
				key TEXT NOT NULL,
				filename TEXT NOT NULL,
				mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
				size INTEGER NOT NULL DEFAULT 0,
				source TEXT NOT NULL DEFAULT 'upload',
				is_del INTEGER NOT NULL DEFAULT 0,
				create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
			);
		`).run();
		await c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_user_file_user ON user_file(user_id, file_id);`).run();
		await c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_attachments_user_type ON attachments(user_id, type, att_id);`).run();
	},

	// otsmail 迁移：分享次数限制与文件柜移除标记
	async otsmail_43DB(c) {
		await ensureColumns(c, 'share', [
			{ name: 'view_limit', ddl: `view_limit INTEGER NOT NULL DEFAULT 0` },
			{ name: 'download_limit', ddl: `download_limit INTEGER NOT NULL DEFAULT 0` }
		]);
		await c.env.db.prepare(`
			CREATE TABLE IF NOT EXISTS file_hidden (
				user_id INTEGER NOT NULL,
				att_id INTEGER NOT NULL,
				create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
				PRIMARY KEY (user_id, att_id)
			);
		`).run();
		// 文件柜统计按附件/文件维度聚合分享次数，补两条窄索引
		await c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_share_att_stats ON share(user_id, kind, att_id);`).run();
		await c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_share_file_stats ON share(user_id, kind, file_id);`).run();
	},

	// otsmail 迁移：AI Agent（信任边界 / 待确认动作 / 技能 / 定时 / 记忆 / 出站 MCP）
	// 与 migrations/2026-12-02-01-agent.sql 同一份 DDL；只建表，不写业务数据。
	async otsmail_44DB(c) {
		await c.env.db.batch([
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS agent_config (
				user_id INTEGER PRIMARY KEY,
				enabled INTEGER NOT NULL DEFAULT 0,
				inbound_address TEXT NOT NULL DEFAULT '',
				update_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
			)`),
			c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_config_inbound ON agent_config(inbound_address) WHERE inbound_address <> ''`),
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS agent_trusted_sender (
				user_id INTEGER NOT NULL,
				email TEXT NOT NULL,
				note TEXT NOT NULL DEFAULT '',
				create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
				PRIMARY KEY (user_id, email)
			)`),
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS agent_run (
				run_id TEXT PRIMARY KEY,
				user_id INTEGER NOT NULL,
				source TEXT NOT NULL,
				status TEXT NOT NULL DEFAULT 'running',
				instruction TEXT NOT NULL DEFAULT '',
				tainted INTEGER NOT NULL DEFAULT 0,
				error TEXT NOT NULL DEFAULT '',
				create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
				finish_time DATETIME
			)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_agent_run_user ON agent_run(user_id, create_time DESC)`),
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS agent_pending_action (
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
			)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_agent_pending_user ON agent_pending_action(user_id, status, action_id DESC)`),
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS agent_audit (
				audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
				user_id INTEGER NOT NULL DEFAULT 0,
				source TEXT NOT NULL DEFAULT '',
				action TEXT NOT NULL DEFAULT '',
				decision TEXT NOT NULL DEFAULT '',
				reason TEXT NOT NULL DEFAULT '',
				detail TEXT NOT NULL DEFAULT '',
				create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
			)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_agent_audit_user ON agent_audit(user_id, audit_id DESC)`),
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS agent_schedule (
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
			)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_agent_schedule_due ON agent_schedule(enabled, next_run_at)`),
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS agent_report (
				report_id INTEGER PRIMARY KEY AUTOINCREMENT,
				user_id INTEGER NOT NULL,
				schedule_id INTEGER NOT NULL DEFAULT 0,
				title TEXT NOT NULL DEFAULT '',
				content TEXT NOT NULL DEFAULT '',
				is_read INTEGER NOT NULL DEFAULT 0,
				create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
			)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_agent_report_user ON agent_report(user_id, report_id DESC)`),
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS agent_memory (
				memory_id INTEGER PRIMARY KEY AUTOINCREMENT,
				user_id INTEGER NOT NULL,
				scope TEXT NOT NULL DEFAULT 'user',
				mem_key TEXT NOT NULL DEFAULT '',
				value TEXT NOT NULL DEFAULT '',
				source TEXT NOT NULL DEFAULT 'manual',
				create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
				update_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
			)`),
			c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_memory_key ON agent_memory(user_id, scope, mem_key)`),
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS agent_mcp_server (
				server_id INTEGER PRIMARY KEY AUTOINCREMENT,
				user_id INTEGER NOT NULL,
				name TEXT NOT NULL DEFAULT '',
				url TEXT NOT NULL DEFAULT '',
				auth_header TEXT NOT NULL DEFAULT '',
				auth_value TEXT NOT NULL DEFAULT '',
				enabled INTEGER NOT NULL DEFAULT 1,
				create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
			)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_agent_mcp_user ON agent_mcp_server(user_id, server_id)`)
		]);
		return [];
	},

	// otsmail 迁移：Google Drive 归档/备份
	// - drive_account：每用户一条，refresh token 用 jwt_secret 派生密钥加密（crypto-box），不落明文
	// - drive_backup：逐文件记录 0=待备份 1=已备份 2=失败，支持重试与容量统计
	// 与 migrations/2026-12-02-02-drive-backup.sql 同一份 DDL；只建表，不写业务数据。
	async otsmail_45DB(c) {
		await c.env.db.batch([
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS drive_account (
				user_id INTEGER PRIMARY KEY,
				email TEXT NOT NULL DEFAULT '',
				refresh_token TEXT NOT NULL DEFAULT '',
				scope TEXT NOT NULL DEFAULT '',
				folder_id TEXT NOT NULL DEFAULT '',
				status INTEGER NOT NULL DEFAULT 1,
				last_error TEXT NOT NULL DEFAULT '',
				create_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
				update_time DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL
			)`),
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS drive_backup (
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
			)`),
			c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_drive_backup_email ON drive_backup(user_id, att_id) WHERE source = 'email' AND att_id > 0`),
			c.env.db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_drive_backup_file ON drive_backup(user_id, file_id) WHERE source = 'upload' AND file_id > 0`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_drive_backup_status ON drive_backup(user_id, status, backup_id)`)
		]);
	},

	// otsmail 迁移：分享加固表（限流 / 解锁 nonce / 定时任务租约）
	// 与 migrations/2026-12-03-01-share-hardening.sql 同一份 DDL。
	// 这三张表此前只在 migrations 里，没进 init，导致新库缺表时分享限流与 nonce 一次性会 fail-open。
	async otsmail_46DB(c) {
		await c.env.db.batch([
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS share_rate (
				rate_key TEXT PRIMARY KEY,
				count INTEGER NOT NULL DEFAULT 0,
				expire_at TEXT NOT NULL
			)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_share_rate_expire ON share_rate(expire_at)`),
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS share_unlock_nonce (
				nonce TEXT PRIMARY KEY,
				share_id INTEGER NOT NULL,
				expire_at TEXT NOT NULL
			)`),
			c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_share_unlock_expire ON share_unlock_nonce(expire_at)`),
			c.env.db.prepare(`CREATE TABLE IF NOT EXISTS task_lease (
				lease_key TEXT PRIMARY KEY,
				lease_until TEXT NOT NULL
			)`)
		]);
	},

	// otsmail 迁移：分享 / 文件柜 / Drive 权限键。
	// 默认把所有角色都授予，保持现有行为不变，只给管理员留出收紧手段。
	async otsmail_47DB(c) {
		await c.env.db.batch([
			c.env.db.prepare(`INSERT INTO perm (perm_id, name, perm_key, pid, type, sort)
				SELECT 63, '文件柜与分享', NULL, 0, 1, 5.3
				WHERE NOT EXISTS (SELECT 1 FROM perm WHERE perm_id = 63)`),
			c.env.db.prepare(`INSERT INTO perm (perm_id, name, perm_key, pid, type, sort)
				SELECT 64, '分享创建', 'share:create', 63, 2, 0
				WHERE NOT EXISTS (SELECT 1 FROM perm WHERE perm_key = 'share:create')`),
			c.env.db.prepare(`INSERT INTO perm (perm_id, name, perm_key, pid, type, sort)
				SELECT 65, '文件柜使用', 'file:use', 63, 2, 1
				WHERE NOT EXISTS (SELECT 1 FROM perm WHERE perm_key = 'file:use')`),
			c.env.db.prepare(`INSERT INTO perm (perm_id, name, perm_key, pid, type, sort)
				SELECT 66, '云盘使用', 'drive:use', 63, 2, 2
				WHERE NOT EXISTS (SELECT 1 FROM perm WHERE perm_key = 'drive:use')`),
			c.env.db.prepare(`INSERT INTO role_perm (role_id, perm_id)
				SELECT r.role_id, p.perm_id
				FROM role r
				CROSS JOIN perm p
				WHERE p.perm_key IN ('share:create', 'file:use', 'drive:use')
					AND NOT EXISTS (
						SELECT 1 FROM role_perm rp WHERE rp.role_id = r.role_id AND rp.perm_id = p.perm_id
					)`)
		]);
	},

	// otsmail 迁移：常用发件人统计覆盖索引
	// 与 migrations/2026-12-05-01-email-type-name-index.sql 同一份 DDL。
	// analysis-service 按 type + name 分组统计，缺索引时每次全表扫描 email。
	async otsmail_48DB(c) {
		await c.env.db.prepare(`CREATE INDEX IF NOT EXISTS idx_email_type_name ON email(type, name);`).run();
	},

	async otsmail_20DB(c) {
		try {
			await c.env.db.prepare(`ALTER TABLE setting ADD COLUMN count_refresh_minutes INTEGER NOT NULL DEFAULT 2;`).run();
		} catch (e) {
			console.warn(`跳过字段：${e.message}`);
		}
	},

};
export { dbInit };
