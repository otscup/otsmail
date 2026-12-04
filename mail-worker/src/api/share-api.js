import app from '../hono/hono';
import result from '../model/result';
import shareService from '../service/share-service';
import userContext from '../security/user-context';

// ---- 登录用户：创建 / 查询 / 取消分享 ----

app.post('/share/create', async (c) => {
	const data = await shareService.create(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.get('/share/list', async (c) => {
	const data = await shareService.list(c, userContext.getUserId(c));
	return c.json(result.ok(data));
});

// 邮件详情附件行：按附件维度返回是否已分享、累计查看/下载次数
app.get('/share/attachment-stats', async (c) => {
	const data = await shareService.attachmentStats(c, c.req.query('emailId'), userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.delete('/share/:id', async (c) => {
	const data = await shareService.revoke(c, c.req.param('id'), userContext.getUserId(c));
	return c.json(result.ok(data));
});

// ---- 公开访问：分享页、取件页、分享文件流（security.js 已放行 /s 与 /pick） ----

// 分享文件：att=邮件附件 / file=文件柜上传
app.get('/s/:token/f/:kindKey/:id', async (c) => {
	return shareService.serveFile(c, c.req.param('token'), c.req.param('kindKey'), c.req.param('id'));
});

app.get('/s/:token', async (c) => {
	return shareService.page(c, c.req.param('token'));
});

app.post('/s/:token/unlock', async (c) => {
	return shareService.unlock(c, c.req.param('token'));
});

app.get('/pick', async (c) => {
	return shareService.pickupPage(c);
});

app.post('/pick', async (c) => {
	return shareService.pickup(c);
});

// 公开取件页（SPA）用：取件码 + 可选密码换取一次性入口地址
app.post('/pick/check', async (c) => {
	return shareService.pickupCheck(c);
});
