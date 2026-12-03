import app from '../hono/hono';
import result from '../model/result';
import driveService from '../service/drive-service';
import userContext from '../security/user-context';

app.get('/drive/status', async (c) => {
	return c.json(result.ok(await driveService.status(c, userContext.getUserId(c))));
});

app.get('/drive/auth-url', async (c) => {
	return c.json(result.ok(await driveService.authUrl(c, userContext.getUserId(c))));
});

// 登录页收到 state=drive:* 后回调这里，把 code 换成 refresh token
app.post('/drive/auth/callback', async (c) => {
	return c.json(result.ok(await driveService.connect(c, userContext.getUserId(c), await c.req.json())));
});

app.post('/drive/backup', async (c) => {
	const body = await c.req.json();
	return c.json(result.ok(await driveService.backup(c, userContext.getUserId(c), body?.items)));
});

app.post('/drive/backup/old', async (c) => {
	return c.json(result.ok(await driveService.backupOld(c, userContext.getUserId(c), await c.req.json())));
});

app.post('/drive/backup/retry', async (c) => {
	const body = await c.req.json().catch(() => ({}));
	return c.json(result.ok(await driveService.retryFailed(c, userContext.getUserId(c), body?.limit)));
});

app.delete('/drive/account', async (c) => {
	return c.json(result.ok(await driveService.disconnect(c, userContext.getUserId(c))));
});
