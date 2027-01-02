#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { assertSafeBaseUrl, DEFAULT_CONFIG, parseToml } from './lib/oauth-staging.mjs';
import { validateBaseOrigin } from './check-privacy-readiness.mjs';
import { evaluateFreePlanEvidence } from './free-plan-gate.mjs';

const REQUIRED = {
  ci: 'candidate',
  artifact: 'candidate',
  accounts: 'staging',
  mailbox: 'staging',
  privacy: 'staging',
  scheduler: 'staging',
  migration: 'staging',
  recovery: 'staging',
  performance: 'staging',
  inbound: 'staging',
  outbound: 'staging',
  webhook: 'staging'
};
// RISK-17 covers both currently usable material and sessions signed before retirement.
const normalizeActor = name => typeof name === 'string' ? name.trim().replace(/^@/, '').toLowerCase() : '';
const CREDENTIAL_OUTCOMES = {
  mailProvider: ['retired', 'verified-never-issued'],
  jwtSigning: ['retired', 'verified-never-used'],
  totp: ['retired', 'verified-never-used'],
  testCredentials: ['retired', 'verified-test-only'],
  priorSessions: ['revoked', 'verified-unaffected']
};
const PILOT_EXCLUSIONS = new Set(['inbound', 'outbound', 'webhook']);
const SHA = /^[0-9a-f]{40}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const PROVIDERS = new Set(['google', 'github', 'apple', 'microsoft', 'linuxdo', 'custom']);

const present = value => typeof value === 'string' && value.trim() !== '';
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);

function requiredGates(scope, edition) {
  const pilot = scope === 'internal-pilot';
  const gates = new Map(Object.entries(REQUIRED).filter(([id]) => !pilot || !PILOT_EXCLUSIONS.has(id)));
  if (pilot) gates.set('pilot-isolation', 'staging');
  else gates.set('credential-retirement', 'candidate');
  if (edition === 'pqc') {
    for (const id of ['e0', 'e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'device-recovery', 'independent-review']) {
      gates.set(`pqc:${id}`, 'staging');
    }
  }
  return gates;
}

export function createEvidenceTemplate(sha, scope, edition) {
  if (!['mail-public-beta', 'internal-pilot'].includes(scope)) throw new Error('Select a valid release scope');
  if (!['free', 'pqc'].includes(edition)) throw new Error('Select the trusted source edition');
  return {
    schemaVersion: 1, scope, edition, executionRuntime: '', sha, artifactSha256: '', stagingOrigin: '',
    hostingPlan: 'workers-free', freePlanReports: null,
    stagingVersionId: '', stagingDeploymentId: '', oauthProviders: [],
    gates: Array.from(requiredGates(scope, edition), ([id, environment]) => ({
      id, environment, sha, status: 'NOT_RUN', owner: '', reviewer: '',
      reference: '', observedAt: '', artifactSha256: '',
      ...(environment === 'staging' && { versionId: '', deploymentId: '' }),
      ...(id === 'credential-retirement' && {
        restrictedReportSha256: '', unresolvedFindings: null,
        disposition: Object.fromEntries(Object.keys(CREDENTIAL_OUTCOMES).map(key => [key, '']))
      })
    }))
  };
}

export function evaluateBetaEvidence(evidence, { sha, scope, edition }) {
  const blocking = [];
  const now = Date.now();
  const require = (condition, id, reason) => {
    if (!condition) blocking.push({ id, reason });
  };
  const pilot = scope === 'internal-pilot';
  const expected = requiredGates(scope, edition);
  require(scope === 'mail-public-beta' || pilot, 'scope', 'Expected mail-public-beta or internal-pilot');
  require(SHA.test(sha ?? ''), 'candidate', 'Expected a full candidate Git SHA');
  require(['free', 'pqc'].includes(edition), 'edition', 'A trusted candidate source edition is required');
  if (!isRecord(evidence)) return { decision: 'BLOCK', blocking: [{ id: 'manifest', reason: 'Evidence manifest is missing or invalid' }] };

  require(evidence.schemaVersion === 1, 'manifest', 'Expected schemaVersion 1');
  require(evidence.scope === scope, 'scope', 'Evidence scope must equal requested scope');
  require(evidence.edition === edition, 'edition', 'Evidence must match the trusted candidate source edition');
  require(['stateless', 'durable'].includes(evidence.executionRuntime), 'runtime', 'Declare the candidate execution runtime');
  require(evidence.sha === sha, 'candidate', 'Evidence belongs to a different commit');
  require(['workers-free', 'workers-paid'].includes(evidence.hostingPlan), 'hosting-plan', 'Declare the verified hosting plan');
  if (evidence.hostingPlan === 'workers-free') {
    const free = evaluateFreePlanEvidence(evidence.freePlanReports);
    require(free.decision === 'PASS_FREE_RESOURCE_CHECKS', 'free-plan', 'Free cloud password, PQC and actual mailbox resource checks must all pass');
    require(['password', 'pqc', 'mailbox'].every(id => {
      const report = evidence.freePlanReports?.[id];
      return report?.sourceSha === sha && report?.sourceDirty === false && DIGEST.test(report?.artifactSha256 || '')
        && report.artifactSha256 === evidence.artifactSha256;
    }), 'free-plan-source', 'Free observations must identify the same clean candidate SHA and accepted artifact');
    require(['password', 'pqc', 'mailbox'].every(id => evidence.freePlanReports?.[id]?.runtime === evidence.executionRuntime),
      'free-plan-runtime', 'Free observations must match the accepted candidate execution runtime');
    const mailbox = evidence.freePlanReports?.mailbox;
    require(mailbox?.artifactBinding?.verified === true
      && mailbox.artifactBinding.entry === (evidence.executionRuntime === 'durable' ? 'free-runtime.js' : 'index.js')
      && DIGEST.test(mailbox.bundle?.sha256 || '') && mailbox.artifactBinding.bundleSha256 === mailbox.bundle.sha256
      && DIGEST.test(mailbox.bundle?.wasmSha256 || '') && mailbox.artifactBinding.wasmSha256 === mailbox.bundle.wasmSha256,
      'free-plan-artifact', 'The measured mailbox Worker and module bytes must be verified against the accepted archive');
  }
  require(DIGEST.test(evidence.artifactSha256 ?? ''), 'artifact', 'Missing SHA-256 of candidate artifact');
  require(present(evidence.stagingOrigin), 'staging', 'Missing accepted staging origin');
  require(present(evidence.stagingVersionId) && present(evidence.stagingDeploymentId), 'staging',
    'Missing active staging Version ID or Deployment ID');

  const providers = evidence.oauthProviders;
  require(Array.isArray(providers), 'scope', 'Declare enabled external OAuth providers, or an empty array');
  if (Array.isArray(providers)) {
    for (const provider of providers) {
      if (!PROVIDERS.has(provider) || expected.has(`oauth:${provider}`)) {
        blocking.push({ id: 'scope', reason: 'Unrecognized or duplicate external OAuth provider' });
      } else {
        expected.set(`oauth:${provider}`, 'staging');
      }
    }
  }

  const rows = new Map();
  if (Array.isArray(evidence.gates)) {
    for (const row of evidence.gates) {
      if (!isRecord(row) || !expected.has(row.id) || rows.has(row.id)) {
        blocking.push({ id: 'manifest', reason: 'Unexpected, invalid or duplicate gate record' });
      } else {
        rows.set(row.id, row);
      }
    }
  }

  for (const [id, environment] of expected) {
    const row = rows.get(id);
    if (!row || row.status !== 'PASS') {
      blocking.push({ id, reason: 'PASS evidence is required' });
      continue;
    }
    require(row.sha === sha && row.environment === environment, id, 'Evidence has a different SHA or environment');
    require(present(row.owner) && present(row.reviewer) && present(row.reference), id,
      'Include the owner, reviewer and evidence reference');
    if (id.startsWith('pqc:')) {
      require(normalizeActor(row.owner) && normalizeActor(row.reviewer)
        && normalizeActor(row.owner) !== normalizeActor(row.reviewer), id, 'PQC product evidence requires an independent reviewer');
    }
    require(present(row.observedAt) && Date.parse(row.observedAt) <= now, id,
      'Include a valid verification time no later than the current time');
    if (id === 'credential-retirement') {
      const owner = normalizeActor(row.owner);
      const reviewer = normalizeActor(row.reviewer);
      require(owner && reviewer && owner !== reviewer,
        id, 'An independent reviewer must verify the account and session disposition');
      require(typeof row.restrictedReportSha256 === 'string' && DIGEST.test(row.restrictedReportSha256) && row.unresolvedFindings === 0,
        id, 'Pin the restricted disposition record and resolve every open credential finding');
      require(isRecord(row.disposition) && Object.entries(CREDENTIAL_OUTCOMES).every(([key, states]) => states.includes(row.disposition[key])) &&
        Object.keys(row.disposition).every(key => Object.hasOwn(CREDENTIAL_OUTCOMES, key)),
        id, 'Include the reviewed provider, JWT, TOTP, test credential and prior session outcomes');
    }
    if (environment === 'staging') {
      require(present(evidence.stagingVersionId) && row.versionId === evidence.stagingVersionId, id,
        'Evidence does not match the active staging Worker version');
      require(present(evidence.stagingDeploymentId) && row.deploymentId === evidence.stagingDeploymentId, id,
        'Evidence does not match the active staging deployment');
    }
    if (id !== 'ci') {
      require(DIGEST.test(row.artifactSha256 ?? '') && row.artifactSha256 === evidence.artifactSha256, id,
        'Evidence does not identify the candidate artifact');
    }
  }
  return { decision: blocking.length ? 'BLOCK' : pilot ? 'GO_INTERNAL_PILOT' : 'GO_PUBLIC_BETA', blocking };
}

async function sha256File(filename) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(filename)) digest.update(chunk);
  return digest.digest('hex');
}

export async function verifyLiveStaging(evidence, rawOrigin, fetchImpl = fetch, access = {}) {
  const origin = assertSafeBaseUrl(validateBaseOrigin(rawOrigin));
  if (origin !== evidence.stagingOrigin) throw new Error('Staging origin differs from the evidence');
  const headers = { Accept: 'application/json' };
  if (access.clientId || access.clientSecret) {
    if (!access.clientId || !access.clientSecret || access.trustedOrigin !== origin) {
      throw new Error('Staging Access credentials require a complete pair and an exactly matching trusted origin');
    }
    headers['CF-Access-Client-Id'] = access.clientId;
    headers['CF-Access-Client-Secret'] = access.clientSecret;
  }
  const wrangler = parseToml(readFileSync(DEFAULT_CONFIG, 'utf8'));
  const worker = wrangler.env?.staging?.name;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(worker ?? '') || worker === wrangler.name) {
    throw new Error('Missing isolated Staging Worker name in the candidate configuration');
  }
  if (!/^[0-9a-f]{32}$/.test(access.accountId ?? '') || !present(access.deploymentsToken)) {
    throw new Error('A Staging Cloudflare account ID and read-only deployments token are required');
  }
  const deploymentsUrl = new URL(`https://api.cloudflare.com/client/v4/accounts/${access.accountId}/workers/scripts/${worker}/deployments`);
  async function readJson(url, requestHeaders, failure) {
    try {
      const response = await fetchImpl(url, {
        method: 'GET', headers: requestHeaders, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000)
      });
      const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
      if (response.ok && type === 'application/json') return await response.json();
    } catch {
      // Network, header and JSON parser errors may contain sensitive input.
    }
    throw new Error(failure);
  }
  const get = path => readJson(new URL(path, origin), headers, 'Staging response did not match the expected JSON contract');
  async function verifyDeployment() {
    const receipt = await readJson(deploymentsUrl, {
      Accept: 'application/json', Authorization: `Bearer ${access.deploymentsToken}`
    }, 'Cloudflare Staging deployment lookup failed');
    // Cloudflare lists the deployment actively serving traffic first.
    const deployments = receipt?.result?.deployments;
    const current = Array.isArray(deployments) && deployments[0];
    if (receipt?.success !== true || current?.id !== evidence.stagingDeploymentId) {
      throw new Error('Active Cloudflare Staging Deployment ID differs from the evidence or is unavailable');
    }
    const versions = current.versions;
    const serving = Array.isArray(versions) ? versions.filter(v => v?.percentage !== 0) : [];
    if (serving.length !== 1 || serving[0]?.version_id !== evidence.stagingVersionId || serving[0].percentage !== 100) {
      throw new Error('The accepted Staging Worker version must serve 100% of deployment traffic');
    }
    const deployedAt = Date.parse(current.created_on);
    if (!present(current.created_on) || !Number.isFinite(deployedAt) || evidence.gates.some(row =>
      row.environment === 'staging' && !(Date.parse(row.observedAt) >= deployedAt))) {
      throw new Error('Staging observations must be recorded on or after the active deployment');
    }
  }

  async function verifyVersion() {
    const version = await get('/api/version');
    if (version?.sha !== evidence.sha || version.versionId !== evidence.stagingVersionId) {
      throw new Error('Serving Staging SHA or Worker Version ID differs from the evidence');
    }
  }

  await verifyDeployment();
  await verifyVersion();
  const config = await get('/api/setting/websiteConfig');
  const settings = config?.data;
  if (config?.code !== 200 || !isRecord(settings?.oauthProviders)
    || ![0, 1].includes(settings.oauthLoginEnabled) || typeof settings.linuxdoSwitch !== 'boolean') {
    throw new Error('Staging public OAuth configuration is unavailable');
  }
  const enabled = new Set();
  for (const [provider, value] of Object.entries(settings.oauthProviders)) {
    if (!isRecord(value) || ![0, 1, false, true].includes(value.enabled)) {
      throw new Error('Staging OAuth provider has an invalid enabled flag');
    }
    if (value.enabled === 1 || value.enabled === true) {
      if (!settings.oauthLoginEnabled || (provider === 'linuxdo' && !settings.linuxdoSwitch)) {
        throw new Error('Staging public OAuth provider flags disagree with the login switches');
      }
      enabled.add(provider);
    }
  }
  if (settings.oauthLoginEnabled === 1 && settings.linuxdoSwitch) enabled.add('linuxdo');
  if (enabled.size !== evidence.oauthProviders.length
    || evidence.oauthProviders.some(provider => !enabled.has(provider))) {
    throw new Error('Enabled Staging OAuth providers differ from the accepted release scope');
  }
  await verifyVersion();
  await verifyDeployment();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const { values } = parseArgs({
      options: {
        evidence: { type: 'string' }, scope: { type: 'string' }, template: { type: 'boolean' },
        artifact: { type: 'string' }, 'staging-origin': { type: 'string' }
      }
    });
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    // Resolve from the committed source, never from the submitter's evidence.
    const sourceEdition = JSON.parse(execFileSync('git', ['show', `${sha}:.epomail-edition.json`], { encoding: 'utf8' }));
    if (sourceEdition.schema !== 1 || !['free', 'pqc'].includes(sourceEdition.edition)) throw new Error('Invalid committed source edition');
    const edition = sourceEdition.edition;
    if (values.template) {
      console.log(JSON.stringify(createEvidenceTemplate(sha, values.scope, edition), null, 2));
      process.exit(0);
    }
    if (!values.evidence || !values.artifact || !values['staging-origin']) {
      throw new Error('Usage: node scripts/public-beta-gate.mjs --evidence <manifest.json> --artifact <archive> --staging-origin <https-origin> --scope <mail-public-beta|internal-pilot>');
    }
    if (execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()) {
      throw new Error('Evaluate evidence in a clean checkout of the candidate');
    }
    const evidence = JSON.parse(readFileSync(values.evidence, 'utf8'));
    const result = evaluateBetaEvidence(evidence, { sha, scope: values.scope, edition });
    if (result.decision !== 'BLOCK') {
      if (await sha256File(values.artifact) !== evidence.artifactSha256) {
        result.blocking.push({ id: 'artifact', reason: 'Archive checksum differs from accepted candidate' });
      }
      try {
        await verifyLiveStaging(evidence, values['staging-origin'], fetch, {
          trustedOrigin: process.env.EPOMAIL_TRUSTED_STAGING_ORIGIN,
          clientId: process.env.CF_ACCESS_CLIENT_ID,
          clientSecret: process.env.CF_ACCESS_CLIENT_SECRET,
          accountId: process.env.EPOMAIL_STAGING_ACCOUNT_ID,
          deploymentsToken: process.env.EPOMAIL_STAGING_DEPLOYMENTS_TOKEN
        });
      } catch (error) {
        result.blocking.push({ id: 'staging', reason: error.message });
      }
      if (result.blocking.length) result.decision = 'BLOCK';
    }
    console.log(JSON.stringify({ sha, scope: values.scope, ...result }, null, 2));
    if (result.decision === 'BLOCK') process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid evidence JSON' : error.message);
    process.exitCode = 2;
  }
}
