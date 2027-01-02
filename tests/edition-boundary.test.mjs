import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const checker = fileURLToPath(new URL('../scripts/check-edition-boundary.mjs', import.meta.url));
function fixture(run) {
  const directory = mkdtempSync(join(tmpdir(), 'epomail-edition-'));
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: directory, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const write = (path, value) => {
    const full = join(directory, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, typeof value === 'string' ? value : JSON.stringify(value));
  };
  const commit = () => { git('add', '.'); git('-c', 'user.name=Edition test', '-c', 'user.email=edition@example.invalid', 'commit', '-qm', 'fixture'); return git('rev-parse', 'HEAD'); };
  const check = (target, source = 'HEAD') => spawnSync(process.execPath, [checker, target, source], { cwd: directory, encoding: 'utf8' });
  try {
    git('init', '-q');
    write('.epomail-edition.json', { schema: 1, edition: 'free' });
    for (const prefix of ['', 'mail-worker/', 'mail-vue/', 'temp_login_ui/']) write(prefix + 'package.json', {});
    run({ write, commit, check });
  } finally {
    rmSync(directory, { recursive: true, force: true });
    assert.equal(existsSync(directory), false);
  }
}

test('free commits are accepted only by the free chain and inspected at the requested SHA', () => fixture(({ write, commit, check }) => {
  const free = commit();
  assert.equal(check('release/free').status, 0);
  assert.equal(check('master').status, 0);
  write('.epomail-edition.json', { schema: 1, edition: 'pqc' }); commit();
  assert.equal(check('pqc/develop').status, 0);
  assert.equal(check('release/free').status, 1);
  assert.equal(check('release/free', free).status, 0);
}));

test('squashed PQC files are blocked even with a free manifest', () => fixture(({ write, commit, check }) => {
  write('scripts/lib/pqc-profile.mjs', 'export {};'); commit();
  const result = check('release/free');
  assert.equal(result.status, 1); assert.match(result.stderr, /PQC files/);
}));

test('a research dependency cannot be introduced through a free package manifest', () => fixture(({ write, commit, check }) => {
  write('package.json', { devDependencies: { openpgp: '6.4.0' } }); commit();
  const result = check('release/free');
  assert.equal(result.status, 1); assert.match(result.stderr, /research dependency/);
}));

test('missing edition manifests and unknown targets fail closed', () => fixture(({ write, commit, check }) => {
  write('.epomail-edition.json', '{}'); commit();
  assert.equal(check('release/free').status, 1);
  assert.equal(check('feature/unknown').status, 1);
}));
