import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const script = fileURLToPath(new URL('../scripts/package-candidate.mjs', import.meta.url));
function write(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, value);
}
function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.email=fixture@localhost', '-c', 'user.name=Fixture', '-c', 'commit.gpgSign=false', ...args], { cwd, encoding: 'utf8' }).trim();
}
function withFixture(check) {
  const tmp = mkdtempSync(path.join(tmpdir(), 'epomail-freeze-test-'));
  try {
    const repo = path.join(tmp, 'source');
    // Keep the cloned public asset byte-identical even with core.autocrlf=true.
    write(path.join(repo, '.gitattributes'), '* text eol=lf\n');
    write(path.join(repo, '.gitignore'), 'mail-worker/dist/\nmail-worker/generated\n');
    write(path.join(repo, 'mail-worker/wrangler.toml'), 'main = "src/index.js"\n');
    write(path.join(repo, 'mail-worker/src/index.js'), 'export default {};\n');
    write(path.join(repo, 'mail-vue/public/_headers'), '/assets/*\n');
    write(path.join(repo, 'temp_login_ui/public/logo.svg'), '<svg/>');
    git(repo, 'init', '-q');
    git(repo, 'add', '.');
    git(repo, 'commit', '-qm', 'fixture');
    check({ tmp, repo, sha: git(repo, 'rev-parse', 'HEAD') });
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
    assert.equal(existsSync(tmp), false);
  }
}
function build(repo, raw, absoluteSource = false, entry = 'index.js') {
  const dist = path.join(repo, 'mail-worker/dist');
  for (const prefix of ['', 'login/']) {
    write(path.join(dist, prefix, 'index.html'), '<html></html>');
    write(path.join(dist, prefix, 'assets/index-abcdefgh.js'), 'export default {};');
    write(path.join(dist, prefix, '.vite/manifest.json'), JSON.stringify({ 'index.html': { isEntry: true, file: 'assets/index-abcdefgh.js' } }));
  }
  for (const name of ['sw.js', 'registerSW.js', 'manifest.webmanifest']) write(path.join(dist, name), '');
  write(path.join(dist, '_headers'), '/assets/*\n');
  write(path.join(dist, 'login/logo.svg'), '<svg/>');
  write(path.join(raw, entry), 'export default {};');
  write(path.join(raw, 'README.md'), raw);
  write(path.join(raw, entry + '.map'), JSON.stringify({ version: 3, sourceRoot: raw,
    sources: [absoluteSource ? path.join(repo, 'mail-worker/src', entry) : path.relative(raw, path.join(repo, 'mail-worker/src', entry))], sourcesContent: ['export default {};'] }));
}
function pack(repo, worker, dest, sha, ...flags) {
  return spawnSync(process.execPath, [script, worker, dest, sha, ...flags], { cwd: repo, encoding: 'utf8' });
}

function assertRejected(result, reason) {
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, reason);
}

test('real packer produces identical bytes across checkouts, file modes, clock and output paths', () => withFixture(({ tmp, repo, sha }) => {
  const second = path.join(realpathSync.native(tmp), 'other', 'long checkout name');
  git(repo, 'clone', '-q', repo, second);
  const hashes = [repo, second].map((checkout, i) => {
    const raw = path.join(tmp, 'worker-output-' + i), dest = path.join(tmp, 'result-' + i);
    build(checkout, raw, i === 1);
    const index = path.join(raw, 'index.js');
    chmodSync(index, i ? 0o755 : 0o644);
    utimesSync(index, 100 + i, 100 + i);
    const run = pack(checkout, raw, dest, sha);
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    const archive = path.join(dest, 'epomail-candidate.tar.gz');
    const tar = (flags, ...files) => execFileSync('tar', [flags, path.basename(archive), ...files], { cwd: dest, encoding: 'utf8' });
    const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
    assert.equal(readFileSync(archive + '.sha256', 'utf8'), digest + '  epomail-candidate.tar.gz\n');
    assert.equal(tar('-xOzf', './SOURCE_SHA').trim(), sha);
    const map = JSON.parse(tar('-xOzf', './bundle/index.js.map'));
    assert.deepEqual(map.sources, ['mail-worker/src/index.js']);
    assert.equal(map.sourceRoot, '');
    assert.doesNotMatch(tar('-tzf'), /README\.md|\.vite/);
    assertRejected(pack(checkout, raw, dest, sha), /Choose a new candidate output directory/);
    return digest;
  });
  assert.equal(hashes[0], hashes[1]);
}));

test('candidate preserves only the accelerator bytes pinned by its tracked source', () => withFixture(({ tmp, repo }) => {
  const wasm = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
  write(path.join(repo, 'mail-worker/src/utils/pbkdf2-sha256.wasm'), wasm);
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'accelerator fixture');
  const sha = git(repo, 'rev-parse', 'HEAD');
  const raw = path.join(tmp, 'wasm-output'), dest = path.join(tmp, 'wasm-result');
  build(repo, raw);
  const name = 'a'.repeat(40) + '-pbkdf2-sha256.wasm';
  write(path.join(raw, name), wasm);
  const run = pack(repo, raw, dest, sha);
  assert.equal(run.status, 0, run.stderr);
  const actual = execFileSync('tar', ['-xOzf', 'epomail-candidate.tar.gz', './bundle/' + name], { cwd: dest });
  assert.deepEqual(actual, wasm);
  write(path.join(raw, name), Buffer.from([0, 97, 115, 109, 1, 0, 0, 1]));
  assertRejected(pack(repo, raw, path.join(tmp, 'wrong-wasm'), sha), /differs from its tracked source/);
  write(path.join(raw, name), wasm);
  write(path.join(raw, 'b'.repeat(40) + '-pbkdf2-sha256.wasm'), wasm);
  assertRejected(pack(repo, raw, path.join(tmp, 'duplicate-wasm'), sha), /duplicate Worker accelerator/);
}));

test('Free candidate freezes its actual entry and SQLite configuration reproducibly and rejects a runtime mismatch', () => withFixture(({ tmp, repo }) => {
  const freeConfig = 'main = "src/free-runtime.js"\n[build]\ncommand = "build source"\n'
    + '[durable_objects]\nbindings = [{ name = "FREE_MAIL_RUNTIME", class_name = "FreeMailRuntime" }]\n'
    + '[[migrations]]\ntag = "free-runtime-v1"\nnew_sqlite_classes = ["FreeMailRuntime"]\n';
  write(path.join(repo, 'mail-worker/wrangler-free.toml'), freeConfig);
  write(path.join(repo, 'mail-worker/src/free-runtime.js'), 'export default {};');
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'Free fixture');
  const sha = git(repo, 'rev-parse', 'HEAD');
  const second = path.join(tmp, 'independent checkout');
  git(repo, 'clone', '-q', repo, second);
  const digests = [repo, second].map((checkout, i) => {
    const raw = path.join(tmp, 'free-raw-' + i), dest = path.join(tmp, 'free-release-' + i);
    build(checkout, raw, Boolean(i), 'free-runtime.js');
    assertRejected(pack(checkout, raw, dest, sha), /Unexpected Wrangler outputs/);
    const run = pack(checkout, raw, dest, sha, '--runtime', 'durable');
    assert.equal(run.status, 0, run.stderr);
    const archive = path.join(dest, 'epomail-candidate.tar.gz');
    const member = name => execFileSync('tar', ['-xOzf', path.basename(archive), './' + name], { cwd: dest, encoding: 'utf8' });
    assert.match(member('wrangler.toml'), /^main = "bundle\/free-runtime.js"\nno_bundle = true/);
    assert.match(member('wrangler.toml'), /new_sqlite_classes = \["FreeMailRuntime"\]/);
    assert.doesNotMatch(member('wrangler.toml'), /\[build\]|command =/);
    assert.equal(member('bundle/free-runtime.js'), 'export default {};');
    assert.deepEqual(JSON.parse(member('bundle/free-runtime.js.map')).sources, ['mail-worker/src/free-runtime.js']);
    return createHash('sha256').update(readFileSync(archive)).digest('hex');
  });
  assert.equal(digests[0], digests[1]);
  const raw = path.join(tmp, 'free-raw-0');
  write(path.join(raw, 'index.js'), 'export default {};');
  assertRejected(pack(repo, raw, path.join(tmp, 'mixed'), sha, '--runtime', 'durable'), /Unexpected Wrangler outputs/);
  assertRejected(pack(repo, raw, path.join(tmp, 'unknown'), sha, '--runtime', 'other'), /Unexpected candidate runtime/);
}));

test('candidate rejects extra assets, unexpected Worker outputs, symlinks and an incorrect SHA before publishing', () => withFixture(({ tmp, repo, sha }) => {
  const raw = path.join(tmp, 'raw'), dest = path.join(tmp, 'candidate'), dist = path.join(repo, 'mail-worker/dist');
  build(repo, raw);
  function rejects(reason, expectedSha = sha) {
    assertRejected(pack(repo, raw, dest, expectedSha), reason);
    assert.equal(existsSync(dest), false);
  }
  for (const file of [path.join(dist, '.env'), path.join(dist, 'assets', 'unexpected-abcdefgh.js'), path.join(raw, 'extra.key')]) {
    write(file, 'fixture');
    rejects(path.dirname(file) === raw ? /Unexpected Wrangler outputs/ : /Static output does not match/);
    rmSync(file);
  }

  const link = path.join(dist, 'assets', 'extra.css');
  let target = path.join(raw, 'index.js');
  try {
    symlinkSync(target, link, 'file');
  } catch (error) {
    // Without Windows symlink privileges, exercise the same rejection with a real junction.
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
    target = raw;
    symlinkSync(target, link, 'junction');
  }
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(realpathSync.native(link), realpathSync.native(target));
  rejects(/Unexpected link or special file/);
  rmSync(link);

  rejects(/exact clean Git checkout/, '0'.repeat(40));
  const map = path.join(raw, 'index.js.map');
  write(map, JSON.stringify({ sources: ['index.js'] }));
  rejects(/outside the candidate checkout/);
  write(map, JSON.stringify({ sources: [path.join(raw, 'index.js')] }));
  rejects(/outside the candidate checkout/);
  for (const source of ['file:///outside/index.js', 'data:text/javascript,export{}', 'C:relative-source.js']) {
    write(map, JSON.stringify({ sources: [source] }));
    rejects(/Unexpected source-map URL scheme/);
  }
  const dirLink = process.platform === 'win32' ? 'junction' : 'dir';
  const outside = path.join(tmp, 'linked-checkout');
  symlinkSync(repo, outside, dirLink);
  write(map, JSON.stringify({ sources: [path.relative(raw, path.join(outside, 'mail-worker/src/index.js'))] }));
  rejects(/outside the candidate checkout/);
  const generated = path.join(repo, 'mail-worker/generated');
  symlinkSync(raw, generated, dirLink);
  write(map, JSON.stringify({ sources: [path.relative(raw, path.join(generated, 'missing.js'))] }));
  rejects(/outside the candidate checkout/);
  write(path.join(repo, 'untracked'), 'fixture');
  rejects(/exact clean Git checkout/);
}));
