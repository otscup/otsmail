import BizError from '../error/biz-error';
import accountService from './account-service';
import orm from '../entity/orm';
import user from '../entity/user';
import perm from '../entity/perm';
import userPerm from '../entity/user-perm';
import { and, asc, count, desc, eq, inArray, like, ne, or, sql } from 'drizzle-orm';
import { emailConst, isDel, roleConst, settingConst, userConst } from '../const/entity-const';
import kvConst from '../const/kv-const';
import KvConst from '../const/kv-const';
import cryptoUtils from '../utils/crypto-utils';
import emailService from './email-service';
import dayjs from 'dayjs';
import permService from './perm-service';
import roleService from './role-service';
import emailUtils from '../utils/email-utils';
import saltHashUtils from '../utils/crypto-utils';
import constant from '../const/constant';
import authCache from './auth-cache';
import { t } from '../i18n/i18n'
import reqUtils from '../utils/req-utils';
import {oauth} from "../entity/oauth";
import {passkey} from "../entity/passkey";
import oauthService from "./oauth-service";
import mcpService from './mcp-service';
import settingService from './setting-service';
import starService from './star-service';
import r2Service from './r2-service';
import totpUtils from '../utils/totp-utils';
import backupCodeService from './backup-code-service';
import twoFactorService from './two-factor-service';
import fileUtils from '../utils/file-utils';
import domainUtils from '../utils/domain-uitls';
import attService from './att-service';

const userService = {

	async loginUserInfo(c, userId) {

		const userRow = await userService.selectById(c, userId);

		if (!userRow) {
			throw new BizError(t('authExpired'), 401);
		}

		const [account, roleRow, permKeys] = await Promise.all([
			accountService.selectByEmailIncludeDel(c, userRow.email),
			roleService.selectById(c, userRow.type),
			userRow.email === c.env.admin ? Promise.resolve(['*']) : permService.userPermKeys(c, userId)
		]);

		const user = {};
		user.userId = userRow.userId;
		user.sendCount = userRow.sendCount;
		user.email = userRow.email;
		user.account = account;
		user.name = account.name;
		user.permKeys = permKeys;
		user.role = roleRow;
		user.type = userRow.type;
		user.avatar = userRow.avatar || '';
		user.twoFactor = userRow.twoFactorSwitch === 1;
		user.twoFactorRequired = userRow.twoFactorRequired === 1;
		user.recoveryEmail = userRow.recoveryEmail || '';
		user.disablePasswordLogin = userRow.disablePasswordLogin === 1;
		user.signature = userRow.signature || '';
		user.skin = ['paper', 'fresh', 'gala', 'classic'].includes(userRow.skin) ? userRow.skin : 'paper';
		user.sendOnEnter = ['enter', 'ctrl', 'off'][userRow.sendOnEnter || 0] || 'enter';

		if (c.env.admin === userRow.email) {
			user.role = constant.ADMIN_ROLE
			user.type = 0;
		}

		return user;
	},


	// 自助改密：必须先验旧密码；开启 2FA 时还要验证码。改完删 KV，所有旧会话失效。
	// 管理员 setPwd 走 skipVerify=true，但仍由 setPwd 再删一次 KV。
	async resetPassword(c, params, userId, skipVerify = false) {

		const { password, oldPassword, twoFactorCode, backupCode } = params;

		if (!password || password.length < 6) {
			throw new BizError(t('pwdMinLength'));
		}
		if (password.length > 30) {
			throw new BizError(t('pwdLengthLimit'));
		}

		if (!skipVerify) {
			const userRow = await this.selectById(c, userId);
			if (!userRow || !oldPassword
				|| !await cryptoUtils.verifyPassword(oldPassword, userRow.salt, userRow.password)) {
				throw new BizError(t('IncorrectPwd'));
			}
			if (userRow.twoFactorSwitch === 1 || userRow.twoFactorRequired === 1) {
				const code = String(twoFactorCode || backupCode || '').trim();
				if (!code) throw new BizError(t('needTwoFactorCode'), 428);
				// 改密属于敏感操作，允许备用码替代 TOTP（验证器丢失时仍能改密）
				if (!await twoFactorService.verifyLoginFactor(c, userRow, code)) {
					throw new BizError(t('twoFactorCodeInvalid'), 428);
				}
			}
		}

		const { salt, hash } = await cryptoUtils.hashPassword(password, c);
		await orm(c).update(user).set({ password: hash, salt: salt }).where(eq(user.userId, userId)).run();
		await c.env.kv.delete(KvConst.AUTH_INFO + userId);
		authCache.clear(userId);
	},

	/**
	 * 直接写入已算好的 hash/salt，不做长度校验、不改 KV 会话。
	 * 仅用于登录时把旧的单轮 SHA-256 哈希平滑升级为 PBKDF2。
	 */
	async updatePwd(c, userId, hash, salt) {
		await orm(c).update(user).set({ password: hash, salt: salt }).where(eq(user.userId, userId)).run();
	},

	selectByEmail(c, email) {
		return orm(c).select().from(user).where(
			and(
				eq(user.email, email),
				eq(user.isDel, isDel.NORMAL)))
			.get();
	},

	async insert(c, params) {
		const { userId } = await orm(c).insert(user).values({ ...params }).returning().get();
		return userId;
	},

	selectByEmailIncludeDel(c, email) {
		return orm(c).select().from(user).where(sql`${user.email} COLLATE NOCASE = ${email}`).get();
	},

	selectByIdIncludeDel(c, userId) {
		return orm(c).select().from(user).where(eq(user.userId, userId)).get();
	},

	selectById(c, userId) {
		return orm(c).select().from(user).where(
			and(
				eq(user.userId, userId),
				eq(user.isDel, isDel.NORMAL)))
			.get();
	},

	// 管理员账号不可被其他后台操作者改密、停用、删除或改角色，避免 user:* 权限越权接管。
	async assertManageableUser(c, userId) {
		const target = await this.selectByIdIncludeDel(c, userId);
		if (!target) {
			throw new BizError(t('userNotExist'));
		}
		if (Number(target.type) === 0 || target.email === c.env.admin) {
			throw new BizError(t('notAllowed'));
		}
		return target;
	},

	async delete(c, userId) {
		await this.assertManageableUser(c, userId);
		const { syncDelete } = await settingService.query(c);
		if (syncDelete === settingConst.syncDelete.OPEN) {
			await this.physicsDelete(c, { userIds: String(userId) });
			await c.env.kv.delete(kvConst.AUTH_INFO + userId)
			authCache.clear(userId);
			return;
		}
		await orm(c).update(user).set({ isDel: isDel.DELETE }).where(eq(user.userId, userId)).run();
		// 账号注销时同步解绑第三方 OAuth 关联，否则 oauth 行残留 userId 指向软删账号：
		// 之前注册过的 Google/GitHub 登录会被 login() 命中 isDel → 报"账号已注销"，且无法用该 OAuth 再注册。
		await oauthService.deleteByUserIds(c, [userId]);
		await c.env.kv.delete(kvConst.AUTH_INFO + userId)
		authCache.clear(userId);
	},

	async physicsDelete(c, params) {
		let { userIds } = params;
		userIds = String(userIds || '').split(',').map(Number).filter(Number.isInteger);
		if (!userIds.length) throw new BizError(t('userNotExist'));
		// 即使是物理删除也必须逐个过管理员保护，避免 user:delete 直接删掉超级管理员。
		for (const userId of userIds) {
			await this.assertManageableUser(c, userId);
		}
		await starService.removeByUserIds(c, userIds);
		await accountService.physicsDeleteByUserIds(c, userIds);
		await oauthService.deleteByUserIds(c, userIds);
		// 账号已不存在，必须同步清掉 MCP 令牌与 OAuth 客户端，否则它们还能继续用到 30 天有效期末。
		await mcpService.deleteByUserIds(c, userIds);
		await orm(c).delete(user).where(inArray(user.userId, userIds)).run();
		for (const userId of userIds) {
			await c.env.kv.delete(KvConst.AUTH_INFO + userId);
			authCache.clear(userId);
		}
	},

	async list(c, params) {

		let { num, size, email, timeSort, status } = params;

		size = Number(size);
		num = Number(num);
		timeSort = Number(timeSort);
		params.isDel = Number(params.isDel);
		if (size > 50) {
			size = 50;
		}

		num = (num - 1) * size;

		const conditions = [];

		if (status > -1) {
			conditions.push(eq(user.status, status));
			conditions.push(eq(user.isDel, isDel.NORMAL));
		}


		if (email) {
			const keyword = '%' + email + '%';
			conditions.push(or(
				sql`${user.email} COLLATE NOCASE LIKE ${keyword}`,
				sql`${oauth.name} COLLATE NOCASE LIKE ${keyword}`
			));
		}


		if (params.isDel) {
			conditions.push(eq(user.isDel, params.isDel));
		}


		const query = orm(c).select({
			...user,
			username: oauth.username,
			trustLevel: oauth.trustLevel,
			avatar: oauth.avatar,
			name: oauth.name
		}).from(user).leftJoin(oauth, eq(oauth.userId, user.userId))
			.where(and(...conditions));


		if (timeSort) {
			query.orderBy(asc(user.userId));
		} else {
			query.orderBy(desc(user.userId));
		}

		const list = await query.limit(size).offset(num);

		const { total } = await orm(c)
			.select({ total: count() })
			.from(user)
			.leftJoin(oauth, eq(oauth.userId, user.userId))
			.where(and(...conditions)).get();
		const userIds = list.map(user => user.userId);

		const types = [...new Set(list.map(user => user.type))];

		const [emailCounts, delEmailCounts, sendCounts, delSendCounts, accountCounts, delAccountCounts, roleList] = await Promise.all([
			emailService.selectUserEmailCountList(c, userIds, emailConst.type.RECEIVE),
			emailService.selectUserEmailCountList(c, userIds, emailConst.type.RECEIVE, isDel.DELETE),
			emailService.selectUserEmailCountList(c, userIds, emailConst.type.SEND),
			emailService.selectUserEmailCountList(c, userIds, emailConst.type.SEND, isDel.DELETE),
			accountService.selectUserAccountCountList(c, userIds),
			accountService.selectUserAccountCountList(c, userIds, isDel.DELETE),
			roleService.selectByIdsHasPermKey(c, types,'email:send')
		]);

		const receiveMap = Object.fromEntries(emailCounts.map(item => [item.userId, item.count]));
		const sendMap = Object.fromEntries(sendCounts.map(item => [item.userId, item.count]));
		const accountMap = Object.fromEntries(accountCounts.map(item => [item.userId, item.count]));

		const delReceiveMap = Object.fromEntries(delEmailCounts.map(item => [item.userId, item.count]));
		const delSendMap = Object.fromEntries(delSendCounts.map(item => [item.userId, item.count]));
		const delAccountMap = Object.fromEntries(delAccountCounts.map(item => [item.userId, item.count]));

		for (const user of list) {

			// 列表响应绝不能带口令哈希、盐或两步验证密钥
			delete user.password;
			delete user.salt;
			delete user.twoFactorSecret;

			const userId = user.userId;

			user.receiveEmailCount = receiveMap[userId] || 0;
			user.sendEmailCount = sendMap[userId] || 0;
			user.accountCount = accountMap[userId] || 0;

			user.delReceiveEmailCount = delReceiveMap[userId] || 0;
			user.delSendEmailCount = delSendMap[userId] || 0;
			user.delAccountCount = delAccountMap[userId] || 0;

			const roleIndex = roleList.findIndex(roleRow => user.type === roleRow.roleId);
			let sendAction = {};

			if (roleIndex > -1) {
				sendAction.sendType = roleList[roleIndex].sendType;
				sendAction.sendCount = roleList[roleIndex].sendCount;
				sendAction.hasPerm = true;
			} else {
				sendAction.hasPerm = false;
			}

			if (user.email === c.env.admin) {
				sendAction.sendType = constant.ADMIN_ROLE.sendType;
				sendAction.sendCount = constant.ADMIN_ROLE.sendCount;
				sendAction.hasPerm = true;
				user.type = 0
			}

			user.sendAction = sendAction;
		}

		return { list, total };
	},

	async updateUserInfo(c, userId, recordCreateIp = false) {



		const activeIp = reqUtils.getIp(c);

		const {os, browser, device} = reqUtils.getUserAgent(c);

		const params = {
			os,
			browser,
			device,
			activeIp,
			activeTime: dayjs().format('YYYY-MM-DD HH:mm:ss')
		};

		if (recordCreateIp) {
			params.createIp = activeIp;
		}

		await orm(c)
			.update(user)
			.set(params)
			.where(eq(user.userId, userId))
			.run();
	},

	async setPwd(c, params) {

		const { password, userId } = params;
		await this.assertManageableUser(c, userId);
		await this.resetPassword(c, { password }, userId, true);
	},

	async setStatus(c, params) {

		const { status, userId } = params;
		await this.assertManageableUser(c, userId);

		await orm(c)
			.update(user)
			.set({ status })
			.where(eq(user.userId, userId))
			.run();

		// 状态/角色变更后立即失效，避免旧 KV 快照继续放行。
		await c.env.kv.delete(KvConst.AUTH_INFO + userId);
		authCache.clear(userId);
	},

	async setType(c, params, callerUserId) {

		const { type, userId } = params;
		await this.assertManageableUser(c, userId);

		// 不允许把角色改成自己的角色：持有 user:set-type 的委托者不能给自己换更大的角色。
		if (Number(userId) === Number(callerUserId)) {
			throw new BizError(t('notAllowed'));
		}

		const roleRow = await roleService.selectById(c, type);

		if (!roleRow) {
			throw new BizError(t('roleNotExist'));
		}

		await orm(c)
			.update(user)
			.set({ type })
			.where(eq(user.userId, userId))
			.run();

		// 角色变了，旧会话里的 type 可能仍是大权限，必须重登。
		await c.env.kv.delete(KvConst.AUTH_INFO + userId);
		authCache.clear(userId);

	},

	async getPerms(c, userId) {
		const rows = await orm(c).select({ permId: userPerm.permId, allow: userPerm.allow }).from(userPerm)
			.where(eq(userPerm.userId, userId)).all();
		return rows;
	},

	async setPerms(c, params, callerUserId) {
		const userId = Number(params.userId);
		// 不允许给自己改权限：否则持有 user:set-type 的委托者可自我提权。
		if (userId === Number(callerUserId)) throw new BizError(t('notAllowed'));
		const target = await orm(c).select({ type: user.type, email: user.email }).from(user).where(eq(user.userId, userId)).get();
		if (!target) throw new BizError(t('userNotExist'));
		// 与 assertManageableUser 对齐：管理员不仅 type=0 不可改，邮箱命中 env.admin 的也不可改。
		if (Number(target.type) === 0 || target.email === c.env.admin) throw new BizError(t('notAllowed'));
		const incoming = Array.isArray(params.overrides) ? params.overrides : [];
		const permIds = [...new Set(incoming.map(item => Number(item.permId)).filter(Boolean))];
		const valid = permIds.length ? await orm(c).select({ permId: perm.permId }).from(perm)
			.where(and(inArray(perm.permId, permIds), eq(perm.type, 2))).all() : [];
		const validIds = new Set(valid.map(item => item.permId));
		const rows = incoming.filter(item => validIds.has(Number(item.permId))).map(item => ({
			userId, permId: Number(item.permId), allow: item.allow ? 1 : 0
		}));
		await orm(c).delete(userPerm).where(eq(userPerm.userId, userId)).run();
		if (rows.length) await orm(c).insert(userPerm).values(rows).run();
	},

	// limit 不为空时做条件自增：把配额判断和写入放进同一条 UPDATE，避免先查后加的并发超发
	async incrUserSendCount(c, quantity, userId, limit = 0) {
		const conditions = [eq(user.userId, userId)];
		if (limit) {
			conditions.push(sql`COALESCE(${user.sendCount}, 0) + ${quantity} <= ${limit}`);
		}
		const result = await orm(c).update(user).set({
			sendCount: sql`COALESCE(${user.sendCount}, 0) + ${quantity}`
		}).where(and(...conditions)).run();
		return !limit || (result?.meta?.changes || 0) > 0;
	},

	// 投递失败时退回 incrUserSendCount 预占的配额，保证不会把「没发出去」的邮件算进额度
	async decrUserSendCount(c, quantity, userId) {
		const amount = Math.max(0, Number(quantity) || 0);
		if (!amount) return;
		await orm(c).update(user).set({
			sendCount: sql`MAX(COALESCE(${user.sendCount}, 0) - ${amount}, 0)`
		}).where(eq(user.userId, userId)).run();
	},

	async updateAllUserType(c, type, curType) {
		await orm(c)
			.update(user)
			.set({ type })
			.where(eq(user.type, curType))
			.run();
	},

	async add(c, params) {

		const { email, type, password } = params;

		if (!c.env.domain.includes(emailUtils.getDomain(email))) {
			throw new BizError(t('notEmailDomain'));
		}

		if (password.length < 6) {
			throw new BizError(t('pwdMinLength'));
		}

		const accountRow = await accountService.selectByEmailIncludeDel(c, email);

		// issue #433 / #426 / #494：管理员手动添加用户时同样不该被软删残留锁死。
		// 与 accountService.add / loginService.register 保持一致。
		if (accountRow && accountRow.isDel === isDel.DELETE) {
			await accountService.physicsDelete(c, { accountId: accountRow.accountId });
			const oldUser = await this.selectByEmailIncludeDel(c, email);
			if (oldUser && oldUser.isDel === isDel.DELETE) {
				await this.physicsDelete(c, { userIds: String(oldUser.userId) });
			}
		} else if (accountRow) {
			throw new BizError(t('isRegAccount'));
		}

		// type=0 是系统管理员，不能由普通 user:add 权限创建；必须 await 角色查询。
		if (Number(type) === 0) {
			throw new BizError(t('notAllowed'));
		}
		const role = await roleService.selectById(c, type);

		if (!role) {
			throw new BizError(t('roleNotExist'));
		}

		const { salt, hash } = await saltHashUtils.hashPassword(password, c);

		const userId = await userService.insert(c, { email, password: hash, salt, type });

		await userService.updateUserInfo(c, userId, true);

		await accountService.insert(c, { userId: userId, email, type, name: emailUtils.getName(email) });
	},

	async resetDaySendCount(c) {
		const roleList = await roleService.selectByIdsAndSendType(c, 'email:send', roleConst.sendType.DAY);
		const roleIds = roleList.map(action => action.roleId);
		await orm(c).update(user).set({ sendCount: 0 }).where(inArray(user.type, roleIds)).run();
	},

	async resetSendCount(c, params) {
		await this.assertManageableUser(c, params.userId);
		await orm(c).update(user).set({ sendCount: 0 }).where(eq(user.userId, params.userId)).run();
	},

	async restore(c, params) {
		const { userId, type } = params
		await this.assertManageableUser(c, userId);
		await orm(c)
			.update(user)
			.set({ isDel: isDel.NORMAL })
			.where(eq(user.userId, userId))
			.run();
		const userRow = await this.selectById(c, userId);
		await accountService.restoreByEmail(c, userRow.email);

		if (type) {
			await emailService.restoreByUserId(c, userId);
			await accountService.restoreByUserId(c, userId);
		}

	},

	// ---- 个人设置：头像 ----

	async setAvatar(c, params, userId) {
		const avatar = String(params.avatar || '').trim();
		// 只允许外链：javascript: / data: 写进 <img src> 就是 XSS
		if (avatar.length > 1000 || (avatar && !/^https?:\/\//i.test(avatar))) {
			throw new BizError(t('avatarUrlInvalid'));
		}
		await orm(c).update(user).set({ avatar }).where(eq(user.userId, userId)).run();
		return { avatar };
	},

	async uploadAvatar(c, params, userId) {
		const base64 = String(params.base64 || params.avatar || '');
		const match = /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.exec(base64);
		if (!match) {
			throw new BizError(t('avatarFormatInvalid'));
		}
		const buff = fileUtils.base64ToUint8Array(fileUtils.base64ToDataStr(base64));
		if (buff.length > 2 * 1024 * 1024) {
			throw new BizError(t('avatarTooLarge'));
		}
		const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
		const key = `avatar/${userId}.${ext}`;
		await r2Service.putObj(c, key, buff, {
			contentType: 'image/' + ext,
			cacheControl: 'max-age=2592000'
		});
		const { r2Domain } = await settingService.query(c);
		// 没配 r2Domain 时回落到 Worker 自带的 /oss 路由
		const url = (domainUtils.toOssDomain(r2Domain) || new URL(c.req.url).origin) + '/' + key;
		await orm(c).update(user).set({ avatar: url }).where(eq(user.userId, userId)).run();
		return { url };
	},

	// ---- 个人设置：两步验证（TOTP） ----

	// 写信页插图：只写 R2 不落库；发送时 attService.toImageUrlHtml 会把站内图片换成 cid 附件
	async uploadImage(c, params) {
		const base64 = String(params.base64 || '');
		const match = /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.exec(base64);
		if (!match) {
			throw new BizError(t('imageFormatInvalid'));
		}
		const buff = fileUtils.base64ToUint8Array(fileUtils.base64ToDataStr(base64));
		if (buff.length > 5 * 1024 * 1024) {
			throw new BizError(t('imageTooLarge'));
		}
		const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
		const key = constant.ATTACHMENT_PREFIX + await fileUtils.getBuffHash(buff) + '.' + ext;
		await r2Service.putObj(c, key, buff, {
			contentType: 'image/' + ext,
			cacheControl: 'max-age=2592000',
			contentDisposition: 'inline'
		});
		const url = await attService.signKey(c, key, c.get('user')?.userId);
		return { key, url };
	},

	// 手机端跨设备同步的两项偏好：邮件签名、回车发送方式
	async updateMySetting(c, params, userId) {
		const data = {};
		if (params.signature !== undefined) {
			data.signature = String(params.signature).slice(0, 2000);
		}
		if (params.sendOnEnter !== undefined) {
			const mode = String(params.sendOnEnter);
			if (['enter', 'ctrl', 'off'].indexOf(mode) === -1) {
				throw new BizError(t('sendOnEnterInvalid'));
			}
			data.sendOnEnter = ['enter', 'ctrl', 'off'].indexOf(mode);
		}
		if (params.skin !== undefined) {
			const skin = String(params.skin);
			if (['paper', 'fresh', 'gala', 'classic'].indexOf(skin) === -1) {
				throw new BizError(t('skinInvalid'));
			}
			data.skin = skin;
		}
		if (Object.keys(data).length > 0) {
			await orm(c).update(user).set(data).where(eq(user.userId, userId)).run();
		}
		const userRow = await this.selectById(c, userId);
		return {
			signature: userRow?.signature || '',
			skin: ['paper', 'fresh', 'gala', 'classic'].includes(userRow?.skin) ? userRow.skin : 'paper',
			sendOnEnter: ['enter', 'ctrl', 'off'][userRow?.sendOnEnter || 0] || 'enter'
		};
	},

	async twoFactorStatus(c, userId) {
		const userRow = await this.selectById(c, userId);
		return {
			enabled: userRow?.twoFactorSwitch === 1,
			required: userRow?.twoFactorRequired === 1,
			backupCode: await backupCodeService.meta(c, userId)
		};
	},

	// 密码登录是否强制两步验证；没开 2FA 时不允许打开，避免把自己锁在门外
	async setTwoFactorRequired(c, required, userId) {
		const userRow = await this.selectById(c, userId);
		if (required && userRow?.twoFactorSwitch !== 1) {
			throw new BizError(t('twoFactorEnableFirst'));
		}
		await orm(c).update(user)
			.set({ twoFactorRequired: required ? 1 : 0 })
			.where(eq(user.userId, userId)).run();
	},

	// 只写 secret 不开启开关：用户拿着密钥加进认证器、再调 enable 才真正生效
	async twoFactorSetup(c, userId) {
		const userRow = await this.selectById(c, userId);
		if (userRow.twoFactorSwitch === 1) {
			throw new BizError(t('twoFactorAlreadyOpen'));
		}
		const secret = totpUtils.randomSecret();
		await orm(c).update(user).set({ twoFactorSecret: secret, twoFactorSwitch: 0 })
			.where(eq(user.userId, userId)).run();
		return { secret, otpauthUrl: totpUtils.otpauthUrl(secret, userRow.email) };
	},

	async twoFactorEnable(c, params, userId) {
		const userRow = await this.selectById(c, userId);
		if (!userRow.twoFactorSecret) {
			throw new BizError(t('twoFactorNotSetup'));
		}
		if (!await totpUtils.verify(userRow.twoFactorSecret, params.code)) {
			throw new BizError(t('twoFactorCodeInvalid'));
		}
		await orm(c).update(user).set({ twoFactorSwitch: 1 }).where(eq(user.userId, userId)).run();
		// 首次开启自动发一批备用码：用户拿到验证器的当下就能把恢复码存好
		const meta = await backupCodeService.meta(c, userId);
		const backupCodes = meta.total === 0 ? await backupCodeService.generate(c, userId) : [];
		await twoFactorService.audit(c, userId, 'enable');
		return { backupCodes };
	},

	// 关闭 2FA：密码 / TOTP / 备用码任一即可（丢了验证器也能靠备用码救回来）
	async twoFactorDisable(c, params, userId) {
		const userRow = await this.selectById(c, userId);
		if (userRow.twoFactorSwitch !== 1) {
			return;
		}
		await twoFactorService.disable(c, userRow, params);
	},

	// 生成/重新生成备用码：必须再验证密码或当前 TOTP，不接受备用码本身
	async twoFactorGenerateBackupCodes(c, params, userId) {
		const userRow = await this.selectById(c, userId);
		if (userRow?.twoFactorSwitch !== 1) {
			throw new BizError(t('twoFactorNotOpen'), 400);
		}
		await twoFactorService.reauth(c, userRow, params, { allowBackupCode: false });
		const codes = await backupCodeService.generate(c, userId);
		await twoFactorService.audit(c, userId, 'backup_code_generate');
		return { codes };
	},

	async twoFactorBackupCodeMeta(c, userId) {
		return backupCodeService.meta(c, userId);
	},

	async twoFactorRebindStart(c, params, userId) {
		const userRow = await this.selectById(c, userId);
		if (!userRow) throw new BizError(t('authExpired'), 401);
		return twoFactorService.startRebind(c, userRow, params);
	},

	async twoFactorRebindConfirm(c, params, userId) {
		const userRow = await this.selectById(c, userId);
		if (!userRow) throw new BizError(t('authExpired'), 401);
		return twoFactorService.confirmRebind(c, userRow, params);
	},

	listByRegKeyId(c, regKeyId) {
		return orm(c)
			.select({email: user.email,createTime: user.createTime})
			.from(user)
			.where(eq(user.regKeyId, regKeyId))
			.orderBy(desc(user.userId))
			.all();
	},

	/**
	 * 绑定或修改辅助安全邮箱（需验证当前登录密码）
	 */
	async updateRecoveryEmail(c, params, userId) {
		const recoveryEmail = String(params?.recoveryEmail || '').trim().toLowerCase();
		const password = String(params?.password || '');

		if (!password) {
			throw new BizError('请先输入当前登录密码以验证身份', 400);
		}

		if (recoveryEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recoveryEmail)) {
			throw new BizError('辅助邮箱格式不正确', 400);
		}

		const userRow = await this.selectById(c, userId);
		if (!userRow) throw new BizError(t('authExpired'), 401);

		if (!await cryptoUtils.verifyPassword(password, userRow.salt, userRow.password)) {
			throw new BizError(t('IncorrectPwd'), 400);
		}

		if (recoveryEmail && recoveryEmail === userRow.email.toLowerCase()) {
			throw new BizError('辅助邮箱不能与当前主邮箱相同', 400);
		}

		await orm(c).update(user).set({ recoveryEmail }).where(eq(user.userId, userId)).run();
		return { recoveryEmail };
	},

	/**
	 * 切换“关闭密码登录”状态（安全熔断：若要关闭，必须至少绑定一种第三方登录方式）
	 */
	async togglePasswordLogin(c, params, userId) {
		const disable = Boolean(params?.disable);
		const password = String(params?.password || '');
		const userRow = await this.selectById(c, userId);
		if (!userRow) throw new BizError(t('authExpired'), 401);

		if (disable) {
			// 二次校验当前密码：token 被盗时不能仅凭会话就把账号锁成只能用第三方登录
			if (!password) {
				throw new BizError('请先输入当前登录密码以验证身份', 400);
			}
			if (!await cryptoUtils.verifyPassword(password, userRow.salt, userRow.password)) {
				throw new BizError(t('IncorrectPwd'), 400);
			}

			// 熔断校验：必须有至少一个活跃的 OAuth 第三方账号或 Passkey 凭据
			const [bindings, passkeys] = await Promise.all([
				orm(c).select().from(oauth)
					.where(and(eq(oauth.userId, userId), or(sql`${oauth.active} IS NULL`, ne(oauth.active, 0)))).all(),
				orm(c).select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, userId)).all()
			]);

			const totalAuth = (bindings?.length || 0) + (passkeys?.length || 0);
			if (totalAuth === 0) {
				throw new BizError('无法关闭密码登录：请至少先绑定一种可用的第三方登录方式（如 GitHub / Google / LinuxDo / OIDC / Passkey），以防账号死锁', 400);
			}
		}

		await orm(c).update(user).set({ disablePasswordLogin: disable ? 1 : 0 })
			.where(eq(user.userId, userId)).run();

		return { disablePasswordLogin: disable };
	}
};

export default userService;
