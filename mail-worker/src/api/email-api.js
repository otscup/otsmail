import app from '../hono/hono';
import { streamSSE } from 'hono/streaming';
import emailService from '../service/email-service';
import * as threadService from '../service/thread-service';
import result from '../model/result';
import userContext from '../security/user-context';
import attService from '../service/att-service';

async function getCounts(c, userId, accountId, allReceive) {
	return emailService.counts(c, userId, accountId, allReceive);
}
app.get('/email/list', async (c) => {
	const data = await emailService.list(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(data));
});

// 会话列表：只读 thread_summary；历史会话由 cron 在后台分批回填，不占请求路径
app.get('/email/threads', async (c) => {
	const userId = userContext.getUserId(c);
	const params = { ...c.req.query(), userId };
	const data = await threadService.listThreads(c, params);
	return c.json(result.ok(data));
});

// 会话详情：返回该会话下按时间正序的邮件摘要，正文继续走 /email/detail
app.get('/email/thread', async (c) => {
	const params = { ...c.req.query(), userId: userContext.getUserId(c) };
	const data = await threadService.threadDetail(c, params);
	return c.json(result.ok(data));
});

app.get('/email/events', async (c) => {
	const userId = userContext.getUserId(c);
	const lastKey = `email:last:${userId}`;
	return streamSSE(c, async (stream) => {
		let last = (await c.env.kv?.get(lastKey)) || '';
		await stream.writeSSE({ event: 'ready', data: JSON.stringify({ last }) });
		while (!stream.aborted) {
			// 60 秒一次：每轮都要读一次 KV，10 秒一轮等于每个常开页面每天 8640 次读。
			// WebSocket（EMAIL_HUB）才是主通道，SSE 只做兜底，1 分钟延迟可接受。
			await stream.sleep(60000);
			if (stream.aborted) break;
			const latest = (await c.env.kv?.get(lastKey)) || '';
			if (latest && latest !== last) {
				last = latest;
				await stream.writeSSE({ event: 'email', data: JSON.stringify({ emailId: latest }) });
			} else {
				await stream.writeSSE({ event: 'ping', data: '' });
			}
		}
	});
});

app.post('/email/ws-ticket', async (c) => {
	if (!c.env.EMAIL_HUB) return c.text('websocket not configured', 503);
	const userId = userContext.getUserId(c);
	const ticket = crypto.randomUUID().replace(/-/g, '');
	await c.env.kv.put(`ws_ticket:${ticket}`, String(userId), { expirationTtl: 60 });
	return c.json(result.ok({ ticket }));
});

app.get('/email/wsock', async (c) => {
	const ticket = c.req.query('ticket') || '';
	const userId = ticket ? await c.env.kv.get(`ws_ticket:${ticket}`) : null;
	if (!userId) return c.text('unauthorized', 401);
	await c.env.kv.delete(`ws_ticket:${ticket}`);
	if (!c.env.EMAIL_HUB) return c.text('websocket not configured', 503);
	const hub = c.env.EMAIL_HUB.get(c.env.EMAIL_HUB.idFromName(String(userId)));
	return hub.fetch(c.req.raw);
});

app.get('/email/latest', async (c) => {
	const list = await emailService.latest(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(list));
});

app.get('/email/unsubscribeList', async (c) => {
	const list = await emailService.unsubscribeList(c, userContext.getUserId(c));
	return c.json(result.ok(list));
});

app.post('/email/learn', async (c) => {
	const body = await c.req.json();
	const category = await emailService.learn(c, body.emailId, userContext.getUserId(c), body.category, body.keyword);
	return c.json(result.ok({category}));
});

app.delete('/email/delete', async (c) => {
	await emailService.delete(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok());
});

app.get('/email/attList', async (c) => {
	const attList = await attService.list(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(attList));
});

app.post('/email/send', async (c) => {
	const email = await emailService.send(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok(email));
});

app.post('/email/schedule', async (c) => {
	const data = await emailService.schedule(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.get('/email/scheduled/list', async (c) => {
	const list = await emailService.listScheduled(c, userContext.getUserId(c));
	return c.json(result.ok(list));
});

app.delete('/email/scheduled/:id', async (c) => {
	await emailService.cancelScheduled(c, c.req.param('id'), userContext.getUserId(c));
	return c.json(result.ok());
});

app.post('/email/retry', async (c) => {
	const { emailId } = await c.req.json();
	const email = await emailService.retry(c, emailId, userContext.getUserId(c));
	return c.json(result.ok(email));
});

app.put('/email/read', async (c) => {
	await emailService.read(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok());
})

app.put('/email/unread', async (c) => {
	await emailService.unread(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok());
})

app.put('/email/category', async (c) => {
	await emailService.moveCategory(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok());
})

app.get('/email/counts', async (c) => {
	const q = c.req.query();
	const data = await getCounts(c, userContext.getUserId(c), Number(q.accountId) || null, q.allReceive === '1');
	return c.json(result.ok(data));
})

app.get('/email/category-counts', async (c) => {
	const q = c.req.query();
	const data = (await getCounts(c, userContext.getUserId(c), Number(q.accountId) || null, q.allReceive === '1')).category;
	return c.json(result.ok(data));
})

app.get('/email/menu-counts', async (c) => {
	const q = c.req.query();
	const data = (await getCounts(c, userContext.getUserId(c), Number(q.accountId) || null, q.allReceive === '1')).menu;
	return c.json(result.ok(data));
})

app.get('/email/detail', async (c) => {
	const data = await emailService.detail(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(data));
})

app.post('/email/spam', async (c) => {
	await emailService.spam(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok());
})

app.post('/email/spamCancel', async (c) => {
	await emailService.spamCancel(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok());
})

app.post('/email/restore', async (c) => {
	await emailService.restore(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok());
})

app.delete('/email/physicsDelete', async (c) => {
	await emailService.physicsDeleteOwn(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok());
})

app.delete('/email/clearDeleted', async (c) => {
	const total = await emailService.clearDeleted(c, userContext.getUserId(c));
	return c.json(result.ok({ total }));
})

