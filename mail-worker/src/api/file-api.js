import app from '../hono/hono';
import result from '../model/result';
import fileService from '../service/file-service';
import userContext from '../security/user-context';

app.get('/file/list', async (c) => {
	const data = await fileService.list(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.get('/file/usage', async (c) => {
	const data = await fileService.usage(c, userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.post('/file/upload', async (c) => {
	const data = await fileService.upload(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.delete('/file/att/:id', async (c) => {
	const deleteObject = c.req.query('deleteObject') === '1';
	const data = await fileService.hideAttachment(c, c.req.param('id'), userContext.getUserId(c), deleteObject);
	return c.json(result.ok(data));
});

app.delete('/file/:id', async (c) => {
	const deleteObject = c.req.query('deleteObject') === '1';
	const data = await fileService.remove(c, c.req.param('id'), userContext.getUserId(c), deleteObject);
	return c.json(result.ok(data));
});
