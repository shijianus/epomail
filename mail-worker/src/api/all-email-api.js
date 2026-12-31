import app from '../hono/hono';
import emailService from '../service/email-service';
import result from '../model/result';
import userContext from '../security/user-context';
import { isAdminUser } from '../utils/admin-utils';
import BizError from '../error/biz-error';
import { readJsonObject } from '../utils/request-body.js';

app.get('/allEmail/list', async (c) => {
	const data = await emailService.allList(c, c.req.query());
	return c.json(result.ok(data));
})

app.get('/allEmail/outbound/unknown', async (c) => {
	const data = await emailService.listUnknownOutbound(c, c.req.query());
	return c.json(result.ok(data));
})

app.post('/allEmail/outbound/resolve', async (c) => {
	const user = userContext.getUser(c);
	if (!isAdminUser(c, user)) {
		throw new BizError('Only the site owner may resolve an ambiguous outbound send', 403, 'admin_required');
	}
	const body = await c.req.json().catch(() => ({}));
	const data = await emailService.resolveUnknownOutbound(c, body);
	return c.json(result.ok(data));
})

app.get('/allEmail/batchDelete', async (c) => {
	c.header('Cache-Control', 'private, no-store');
	return c.json(result.ok(await emailService.previewBatchDelete(c, c.req.query())));
});

// Both entry points commit only the exact IDs and owners shown at confirmation.
const deleteConfirmed = async (c) => {
	const rows = await emailService.physicsDelete(c, await readJsonObject(c));
	return c.json(result.mailChanges(rows));
};
app.delete('/allEmail/delete', deleteConfirmed);
app.delete('/allEmail/batchDelete', deleteConfirmed);

app.get('/allEmail/latest', async (c) => {
	const list = await emailService.allEmailLatest(c, c.req.query());
	return c.json(result.ok(list));
})
