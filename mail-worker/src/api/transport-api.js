import app from '../hono/hono';
import result from '../model/result';
import {
	isEdgeEnvironment, recordTransportCheck, transportEnabled, TRANSPORT_OBSERVATION, TRANSPORT_PATH
} from '../service/transport-security-service.js';

app.get(TRANSPORT_PATH, c => {
	if (!transportEnabled(c.env)) {
		return c.json(result.fail('Not found', 404, 'TRANSPORT_DISABLED'), 404);
	}
	const observation = c.env[TRANSPORT_OBSERVATION];
	if (!observation) return c.json(result.fail('Unavailable', 503, 'TRANSPORT_UNAVAILABLE'), 503);
	if (c.req.method === 'GET' && isEdgeEnvironment(c.env)) {
		c.executionCtx.waitUntil(recordTransportCheck(c, observation).catch(() => {
			console.warn('transport_check_unrecorded');
		}));
	}
	return c.json(result.ok(observation));
});
