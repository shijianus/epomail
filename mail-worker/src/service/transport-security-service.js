import { getMailDb } from '../utils/db-accessor.js';

export const TRANSPORT_PATH = '/my/transport-security';
export const TRANSPORT_OBSERVATION = Symbol('transportObservation');
const versions = new Map([['TLSv1.3', 'TLS 1.3'], ['TLSv1.2', 'TLS 1.2']]);
const classicalGroups = new Set(['X25519', 'P-256']);
const metricPrefix = 'transport_check:';

export function transportEnabled(env) {
	return env.TRANSPORT_INFO_ENABLED === true || env.TRANSPORT_INFO_ENABLED === 'true';
}

export function isEdgeEnvironment(env) {
	return ['production', 'staging'].includes(env.ENVIRONMENT) && ![env.dev, env.DEV].some(value => value === true || value === 'true');
}

// Capture only the allowlisted projection before the /api rewrite. Local
// runtimes may populate cf with simulated network information.
export function observeTransport(request, env) {
	const cf = isEdgeEnvironment(env) && request.url.startsWith('https://') ? request.cf : null;
	const tlsVersion = versions.get(cf?.tlsVersion) ?? null;
	const group = cf?.tlsClientKeyExchangeGroup;
	let state = 'unknown';
	if (tlsVersion === 'TLS 1.3' && group === 'X25519MLKEM768') state = 'hybrid';
	else if (tlsVersion && classicalGroups.has(group)) state = 'classical';
	return {
		scope: 'client_edge', state, tlsVersion,
		group: state === 'unknown' ? null : group,
		observedAt: new Date().toISOString()
	};
}

// Count only authenticated connection checks, not users or overall API traffic.
export async function recordTransportCheck(c, { state, observedAt }) {
	const bucket = state === 'hybrid' ? 'H' : state === 'classical' ? 'C' : 'U';
	const day = new Date(observedAt).toISOString().slice(0, 10);
	await getMailDb(c).prepare(`INSERT INTO mail_ingress_stat(metric,total) VALUES (?,1)
		ON CONFLICT(metric) DO UPDATE SET total=total+1`).bind(`${metricPrefix}${day}:${bucket}`).run();
}

export async function transportChecksToday(c, now = new Date()) {
	const day = now.toISOString().slice(0, 10);
	const key = `${metricPrefix}${day}:`;
	const { results } = await getMailDb(c).prepare('SELECT metric,total FROM mail_ingress_stat WHERE metric IN (?,?,?)')
		.bind(`${key}H`, `${key}C`, `${key}U`).all();
	const counts = { H: 0, C: 0, U: 0 };
	for (const row of results) counts[row.metric.slice(-1)] = row.total;
	const known = counts.H + counts.C;
	const total = known + counts.U;
	return { day, ...counts, coverage: known ? counts.H / known : null, unknownRate: total ? counts.U / total : null };
}

export function transportRetentionDue(event, env) {
	if (event?.cron === '0 16 * * *') return true;
	// Staging has a single five-minute cron slot. Only run this maintenance
	// task at 16:00 UTC, independently of the other nightly jobs.
	if (env.ENVIRONMENT !== 'staging' || event?.cron !== '*/5 * * * *' || !Number.isFinite(event.scheduledTime)) return false;
	const time = new Date(event.scheduledTime);
	return time.getUTCHours() === 16 && time.getUTCMinutes() === 0;
}

export async function purgeTransportChecks(c, now = new Date()) {
	// Keep today and the previous 29 UTC days, even after sampling is disabled.
	const firstDay = new Date(now.getTime() - 29 * 86400000).toISOString().slice(0, 10);
	await getMailDb(c).prepare(`DELETE FROM mail_ingress_stat WHERE metric GLOB 'transport_check:????-??-??:[HCU]'
		AND metric < ?`).bind(metricPrefix + firstDay).run();
}
