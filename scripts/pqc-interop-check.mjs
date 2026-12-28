#!/usr/bin/env node
// E0 inventory only. Neither a package name nor an advertised ID proves interoperability.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PROFILE = 'epm-openpgp-pq-v1';
const CANDIDATE = /open[-_]?pgp|sequoia|pgpainless|gnupg|gpgme|(?:^|\/)(?:r?pgp|rnp)(?:-|$)|^@proton(?:mail|tech)?\/crypto$/i;
const GPG = process.platform === 'win32'
  ? ['C:/Program Files/Git/usr/bin/gpg.exe', 'C:/Program Files/GnuPG/bin/gpg.exe', 'C:/Program Files (x86)/GnuPG/bin/gpg.exe']
  : ['/usr/bin/gpg', '/usr/local/bin/gpg', '/opt/homebrew/bin/gpg'];

// Read names, not package code. Restrict the lock scan to pnpm v9 package records,
// not integrity strings, URLs, comments, or every occurrence of "pgp" in the file.
export function inspectPackages(dir) {
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const declared = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
    .flatMap(field => Object.keys(manifest[field] ?? {})).filter(name => CANDIDATE.test(name));
  const lock = readFileSync(join(dir, 'pnpm-lock.yaml'), 'utf8');
  const packages = lock.split(/^packages:\s*$/m)[1]?.split(/^snapshots:\s*$/m)[0];
  if (!/^lockfileVersion: ['"]?9\.0['"]?\s*$/m.test(lock) || !packages) throw new Error('Unknown lock format');
  const locked = [...packages.matchAll(/^  ['"]?((?:@[\w.-]+\/)?[\w.-]+)@([\w.+-]+)['"]?:/gm)]
    .filter(([, name]) => CANDIDATE.test(name)).map(([, name, version]) => `${name}@${version}`);
  const store = join(dir, 'node_modules', '.pnpm');
  const installed = existsSync(store) ? readdirSync(store)
    .map(entry => entry.replace(/^(@[\w.-]+)\+/, '$1/').match(/^((?:@[\w.-]+\/)?[\w.-]+)@([\w.+-]+)/))
    .filter(match => match && CANDIDATE.test(match[1])).map(match => match[0]) : null;
  return { declared, locked, installed };
}

export function parseGpg(versionText, config) {
  const version = /^gpg \(GnuPG\) ([\d.]+[\w.+-]*)\r?$/m.exec(versionText)?.[1];
  const libgcrypt = /^libgcrypt ([\d.]+[\w.+-]*)\r?$/m.exec(versionText)?.[1];
  const fields = {};
  for (const line of config.trim().split(/\r?\n/)) {
    const match = /^cfg:(pubkey|pubkeyname|ciphername|compressname):([\w.+-]+(?:;[\w.+-]+)*)$/.exec(line);
    if (!match || fields[match[1]]) throw new Error('Invalid GnuPG config');
    fields[match[1]] = match[2].split(';');
  }
  if (!version || !libgcrypt || !fields.pubkey?.every(id => /^\d+$/.test(id)) ||
      fields.pubkey.length !== fields.pubkeyname?.length || !fields.ciphername || !fields.compressname) {
    throw new Error('Incomplete GnuPG evidence');
  }
  const publicKeyIds = fields.pubkey.map(Number);
  return {
    version, libgcrypt, publicKeyIds, publicKeyNames: fields.pubkeyname,
    advertisesAES256: fields.ciphername.includes('AES256'),
    advertisesUncompressed: fields.compressname.includes('Uncompressed'),
    missingPublicKeyIds: [35, 30].filter(id => !publicKeyIds.includes(id))
  };
}

export function probeGpg(executable, run = spawnSync) {
  const home = mkdtempSync(join(tmpdir(), 'epomail-e0-'));
  try {
    // Relative homedir also works with the MSYS build bundled with Git for Windows.
    const env = { HOME: home, GNUPGHOME: '.', USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
      TMP: home, TEMP: home, TMPDIR: home, LC_ALL: 'C', SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR };
    const query = (...args) => {
      const result = run(executable, ['--no-options', '--homedir', '.', '--batch', '--no-tty', '--no-autostart',
        '--no-default-keyring', '--disable-dirmngr', ...args], {
        cwd: home, env, encoding: 'utf8', windowsHide: true, timeout: 10_000, maxBuffer: 64 * 1024,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      if (result.error || result.status !== 0) throw new Error('GnuPG inventory failed');
      return result.stdout;
    };
    return parseGpg(query('--version'), query('--with-colons', '--list-config', 'pubkey pubkeyname ciphername compressname'));
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
    if (existsSync(home)) throw new Error('Temporary home not removed');
  }
}

function inventory() {
  const packages = Object.fromEntries(['.', 'mail-vue', 'mail-worker', 'temp_login_ui']
    .map(dir => [dir, inspectPackages(join(ROOT, dir))]));
  // Do not run PATH wrappers or load third-party modules discovered by the survey.
  const gpg = GPG.filter(path => existsSync(path)).map(path => ({ path, ...probeGpg(path) }));
  return {
    profile: PROFILE, scope: 'local-inventory-only', gate: 'BLOCKED',
    runtime: { node: process.version, platform: process.platform, os: release(), arch: process.arch },
    packages, gpg,
    unverified: ['protected-backup-restore', 'RFC9980-Appendix-A', 'independent-bidirectional-interop',
      'certificate-and-rejection-checks', 'browser-worker-budgets', 'supply-chain-approval']
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv.length !== 2) throw new Error('No arguments accepted');
    console.log(JSON.stringify(inventory(), null, 2));
    process.exitCode = 2; // Only an actual independent verification can change the gate.
  } catch {
    console.error(JSON.stringify({ profile: PROFILE, gate: 'BLOCKED', error: 'INVENTORY_FAILED' }));
    process.exitCode = 1;
  }
}
