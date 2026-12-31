import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import worker from '../src/index.js';
import jwtUtils from '../src/utils/jwt-utils.js';
import {
	observeTransport, purgeTransportChecks, recordTransportCheck, transportChecksToday, transportEnabled, transportRetentionDue
} from '../src/service/transport-security-service.js';

const url = 'https://example.test/api/my/transport-security';
const edge = { ENVIRONMENT: 'staging', TRANSPORT_INFO_ENABLED: 'true' };
const hybrid = { tlsVersion: 'TLSv1.3', tlsClientKeyExchangeGroup: 'X25519MLKEM768' };

beforeAll(async () => {
	// The normal session middleware may update activity when the local date rolls over.
	await env.db.prepare(`CREATE TABLE IF NOT EXISTS user (
		user_id INTEGER PRIMARY KEY, email TEXT, type INTEGER, status INTEGER, is_del INTEGER, auth_version INTEGER,
		active_time DATETIME, active_ip TEXT, os TEXT, browser TEXT, device TEXT
	)`).run();
	await env.db.prepare('CREATE TABLE IF NOT EXISTS mail_ingress_stat(metric TEXT PRIMARY KEY, total INTEGER NOT NULL DEFAULT 0)').run();
});

async function withSession(run, ageDays = 0) {
	const userId = crypto.getRandomValues(new Uint32Array(1))[0] + 1;
	const email = `${crypto.randomUUID()}@example.test`;
	const token = crypto.randomUUID();
	const bearer = await jwtUtils.generateToken({ env }, { userId, token, authVersion: 1 }, 600);
	try {
		await env.db.batch([
			env.db.prepare('INSERT INTO user (user_id,email,type,status,is_del,auth_version) VALUES (?,?,1,0,0,1)').bind(userId, email),
			env.db.prepare(`INSERT INTO user_session(user_id,token,user_json,refresh_time,expires_at)
				VALUES (?,?,?,?,unixepoch()+600)`).bind(userId, token, JSON.stringify({ userId, email }),
					new Date(Date.now() - ageDays * 86400000).toISOString())
		]);
		await run(bearer, userId);
	} finally {
		await env.db.batch([
			env.db.prepare('DELETE FROM user_session WHERE user_id=?').bind(userId),
			env.db.prepare('DELETE FROM user WHERE user_id=?').bind(userId),
			env.db.prepare("DELETE FROM mail_ingress_stat WHERE metric GLOB 'transport_check:*'")
		]);
		await env.kv.delete(`auth-uid:${userId}`);
	}
}

async function check(token, cf, overrides = {}) {
	const ctx = createExecutionContext();
	const request = new Request(`${url}?tlsClientKeyExchangeGroup=X25519MLKEM768`, {
		cf, headers: { token, 'cf-tls-client-key-exchange-group': 'X25519MLKEM768', tlsVersion: 'TLSv1.3' }
	});
	const response = await worker.fetch(request, { ...env, ...edge, DEV: false, dev: false, ...overrides }, ctx);
	await waitOnExecutionContext(ctx);
	expect(response.headers.get('Cache-Control')).toBe('private, no-store');
	const body = await response.json();
	expect(body.code).toBe(response.status);
	return body;
}

describe('T01 client to edge observations', () => {
	it.each([
		['TLSv1.3', 'X25519MLKEM768', 'hybrid', 'TLS 1.3'],
		['TLSv1.3', 'P-256', 'classical', 'TLS 1.3'],
		['TLSv1.2', 'X25519', 'classical', 'TLS 1.2'],
		['TLSv1.2', 'X25519MLKEM768', 'unknown', 'TLS 1.2'],
		['TLSv1.3', 'UNK', 'unknown', 'TLS 1.3'],
		['TLSv1.3', 'NONE', 'unknown', 'TLS 1.3'],
		['TLSv1.3', 'unrecognised', 'unknown', 'TLS 1.3'],
		['TLSv1.3', undefined, 'unknown', 'TLS 1.3'],
		['TLSv1.4', 'X25519', 'unknown', null],
		[undefined, 'X25519MLKEM768', 'unknown', null]
	])('classifies %s / %s without guessing', (tlsVersion, tlsClientKeyExchangeGroup, state, version) => {
		const data = observeTransport({ url, cf: { tlsVersion, tlsClientKeyExchangeGroup } }, edge);
		expect(data).toEqual({ scope: 'client_edge', state, tlsVersion: version,
			group: state === 'unknown' ? null : tlsClientKeyExchangeGroup, observedAt: new Date(data.observedAt).toISOString() });
	});

	it('does not trust simulated metadata or non-HTTPS requests', () => {
		for (const context of [{}, { ENVIRONMENT: 'smoke' }, { ...edge, DEV: 'true' }]) {
			expect(observeTransport({ url, cf: hybrid }, context)).toMatchObject({ state: 'unknown', tlsVersion: null, group: null });
		}
		expect(observeTransport({ url: 'http://localhost/', cf: hybrid }, edge).state).toBe('unknown');
		for (const flag of [undefined, false, 'false', '1', 'yes']) expect(transportEnabled({ TRANSPORT_INFO_ENABLED: flag })).toBe(false);
	});

	it('keeps the disabled response private and uncounted across daily session refresh', () => withSession(async (token, userId) => {
		expect(await check(token, hybrid, { TRANSPORT_INFO_ENABLED: false }))
			.toMatchObject({ code: 404, errorCode: 'TRANSPORT_DISABLED' });
		expect(await env.db.prepare('SELECT active_time FROM user WHERE user_id=?').bind(userId).first('active_time')).toBeTruthy();
		expect(await env.db.prepare('SELECT count(*) AS n FROM mail_ingress_stat').first('n')).toBe(0);
	}, 2));

	it('checks a real session, projects only the original cf and never reuses a previous result', () => withSession(async token => {
		expect((await check('', hybrid)).code).toBe(401);
		expect(await check(token, hybrid, { TRANSPORT_INFO_ENABLED: undefined })).toMatchObject({ code: 404, errorCode: 'TRANSPORT_DISABLED' });
		expect((await check(token, hybrid, { ENVIRONMENT: 'smoke' })).data.state).toBe('unknown');
		expect((await transportChecksToday({ env })).unknownRate).toBeNull();
		const responses = await Promise.all([
			check(token, { ...hybrid, city: 'not-returned' }),
			check(token, { ...hybrid, tlsClientKeyExchangeGroup: 'X25519' }),
			check(token, {})
		]);
		expect(responses.map(r => r.data.state)).toEqual(['hybrid', 'classical', 'unknown']);
		expect(responses[2].data).toEqual({ scope: 'client_edge', state: 'unknown', tlsVersion: null, group: null, observedAt: expect.any(String) });
		const rows = await env.db.prepare('SELECT metric, total FROM mail_ingress_stat ORDER BY metric').all();
		expect(rows.results).toEqual(responses.map(({ data }, i) => ({
			metric: `transport_check:${data.observedAt.slice(0, 10)}:${['H', 'C', 'U'][i]}`, total: 1
		})).sort((a, b) => a.metric.localeCompare(b.metric)));
	}));
});

describe('T03 anonymous UTC connection checks', () => {
	it('uses one existing staging tick even with observations disabled, without duplicating the production nightly job', () => {
		const staging = { ENVIRONMENT: 'staging', TRANSPORT_INFO_ENABLED: 'false' };
		const production = { ENVIRONMENT: 'production' };
		const tick = { cron: '*/5 * * * *', scheduledTime: Date.parse('2026-12-31T16:00:00Z') };
		expect(transportRetentionDue(tick, staging)).toBe(true);
		expect(transportRetentionDue(tick, production)).toBe(false);
		expect(transportRetentionDue({ cron: '0 16 * * *' }, production)).toBe(true);
		for (const scheduledTime of [undefined, NaN, tick.scheduledTime - 300000, tick.scheduledTime + 300000, tick.scheduledTime + 3600000]) {
			expect(transportRetentionDue({ ...tick, scheduledTime }, staging)).toBe(false);
		}
	});

	it('counts concurrent samples, represents empty denominators and retains exactly 30 UTC dates', async () => {
		const c = { env };
		const now = new Date('2026-02-01T00:00:00Z');
		const count = (state, observedAt = now) => recordTransportCheck(c, { state, observedAt });
		try {
			expect(await transportChecksToday(c, now)).toMatchObject({ coverage: null, unknownRate: null });
			await count('unknown');
			expect(await transportChecksToday(c, now)).toMatchObject({ coverage: null, unknownRate: 1 });
			await Promise.all([count('hybrid'), count('hybrid'), count('classical'),
				count('hybrid', '2026-02-01T01:00:00+02:00'), count('unknown', '2026-01-02'), count('classical', '2026-01-03')]);
			expect(await transportChecksToday(c, now)).toEqual({ day: '2026-02-01', H: 2, C: 1, U: 1, coverage: 2 / 3, unknownRate: 0.25 });
			await env.db.prepare("INSERT INTO mail_ingress_stat VALUES ('hard_intercept',1)").run();
			await purgeTransportChecks(c, now);
			const { results } = await env.db.prepare('SELECT metric FROM mail_ingress_stat ORDER BY metric').all();
			expect(results.map(row => row.metric)).toEqual(['hard_intercept', 'transport_check:2026-01-03:C', 'transport_check:2026-01-31:H',
				'transport_check:2026-02-01:C', 'transport_check:2026-02-01:H', 'transport_check:2026-02-01:U']);
		} finally {
			await env.db.prepare("DELETE FROM mail_ingress_stat WHERE metric GLOB 'transport_check:*' OR metric='hard_intercept'").run();
		}
	});
});
