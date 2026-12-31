import app from '../hono/hono';
import emailService from '../service/email-service';
import { readSendStatus } from '../service/mail-outbound-service.js';
import result from '../model/result';
import userContext from '../security/user-context';
import attService from '../service/att-service';
import aiService from '../service/ai-service';
import hashUtils from '../utils/hash-utils';
import { readJsonObject } from '../utils/request-body.js';

const handleEmailList = async (c) => {
	const query = c.req.method === 'GET' ? c.req.query() : (await c.req.json().catch(() => ({})));
	const data = await emailService.list(c, query, userContext.getUserId(c));
	return c.json(result.ok(data));
};
app.get('/email/list', handleEmailList);
app.post('/email/list', handleEmailList);

app.get('/email/analytics', async (c) => {
	const data = await emailService.getAnalytics(c, userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.get('/email/sidebarStats', async (c) => {
	const data = await emailService.getSidebarStats(c, userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.get('/email/latest', async (c) => {
	const list = await emailService.latest(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(list));
});

app.delete('/email/delete', async (c) => {
	const rows = await emailService.delete(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.mailChanges(rows));
});

app.get('/email/attList', async (c) => {
	const attList = await attService.list(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(attList));
});

app.get('/email/send-status', async (c) => {
	const { accountId, idempotencyKey } = c.req.query();
	const state = await readSendStatus(c, userContext.getUserId(c), Number(accountId), idempotencyKey);
	c.header('Cache-Control', 'private, no-store');
	return c.json(result.ok(state));
});

app.post('/email/send', async (c) => {
	const body = await readJsonObject(c);
	const headerKey = c.req.header('Idempotency-Key');
	if (headerKey && !body.idempotencyKey) body.idempotencyKey = headerKey;
	const email = await emailService.send(c, body, userContext.getUserId(c));
	return c.json(result.ok(email));
});

app.put('/email/read', async (c) => {
	await emailService.read(c, await readJsonObject(c), userContext.getUserId(c));
	return c.json(result.ok());
});

app.put('/email/spam', async (c) => {
	await emailService.setSpam(c, await readJsonObject(c), userContext.getUserId(c));
	return c.json(result.ok());
});

app.put('/email/reportNotSpam', async (c) => {
	await emailService.reportNotSpam(c, await readJsonObject(c), userContext.getUserId(c));
	return c.json(result.ok());
});

app.put('/email/reportSpam', async (c) => {
	const rows = await emailService.reportSpam(c, await readJsonObject(c), userContext.getUserId(c));
	return c.json(result.mailChanges(rows));
});

app.put('/email/labels', async (c) => {
	await emailService.updateLabels(c, await readJsonObject(c), userContext.getUserId(c));
	return c.json(result.ok());
});

app.post('/email/translate', async (c) => {
	const res = await aiService.translate(c, await readJsonObject(c));
	if (typeof res === 'string') {
		return c.json(result.ok({ translatedText: res, translatedHtml: '', isHtml: false }));
	}
	return c.json(result.ok(res));
});

app.put('/email/snooze', async (c) => {
	await emailService.setSnooze(c, await readJsonObject(c), userContext.getUserId(c));
	return c.json(result.ok());
});

app.put('/email/restore', async (c) => {
	const rows = await emailService.restore(c, await readJsonObject(c), userContext.getUserId(c));
	return c.json(result.mailChanges(rows));
});

app.get('/email/searchSuggestions', async (c) => {
	const data = await emailService.searchSuggestions(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.get('/email/get', async (c) => {
	const hash = c.req.query('hash') || c.req.query('mailHash');
	let emailId = Number(c.req.query('emailId'));
	const userId = userContext.getUserId(c);

	if (hash) {
		emailId = await hashUtils.decodeEmailHash(hash, userId, c.env.jwt_secret);
		if (!emailId) {
			return c.json(result.fail('Email not found'));
		}
	}

	if (!emailId) {
		return c.json(result.fail('Missing email identifier'));
	}

	const emailRow = await emailService.selectById(c, emailId, userId, true);
	if (!emailRow) {
		return c.json(result.fail('Email not found'));
	}
	return c.json(result.ok(emailRow));
});

