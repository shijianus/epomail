import app from '../hono/hono';
import analysisService from '../service/analysis-service';
import result from '../model/result';
import { transportChecksToday, transportEnabled } from '../service/transport-security-service.js';

app.get('/analysis/echarts', async (c) => {
	const data = await analysisService.echarts(c, c.req.query());
	if (transportEnabled(c.env)) {
		// Do not put the live UTC sample in the time-zone-specific KV cache.
		const transportChecks = await transportChecksToday(c).catch(() => null);
		return c.json(result.ok({ ...data, transportChecks }));
	}
	return c.json(result.ok(data));
})
