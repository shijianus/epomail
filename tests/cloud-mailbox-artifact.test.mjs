import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { verifyCloudMailboxArtifact } from '../scripts/lib/cloud-mailbox-artifact.mjs';

const sourceSha = 'a'.repeat(40);
const wasmName = 'b'.repeat(40) + '-pbkdf2-sha256.wasm';
const script = Buffer.from('export default {};');
const wasm = Buffer.from([0, 97, 115, 109]);
const options = { sourceSha, sourceDirty: false, entry: 'index.js', script, wasmName, wasm };

function fixture(run) {
  const root = mkdtempSync(path.join(tmpdir(), 'epomail-cloud-artifact-'));
  try {
    const contents = path.join(root, 'contents'), archive = path.join(root, 'candidate.tar.gz');
    mkdirSync(path.join(contents, 'bundle'), { recursive: true });
    writeFileSync(path.join(contents, 'SOURCE_SHA'), sourceSha + '\n');
    writeFileSync(path.join(contents, 'wrangler.toml'), 'main = "bundle/index.js"\n');
    writeFileSync(path.join(contents, 'bundle/index.js'), script);
    writeFileSync(path.join(contents, 'bundle', wasmName), wasm);
    const pack = () => execFileSync('tar', ['-czf', 'candidate.tar.gz', '-C', 'contents', '.'], { cwd: root, stdio: 'pipe' });
    pack(); run({ contents, archive, pack });
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    assert.equal(existsSync(root), false);
  }
}

test('cloud mailbox binding reads real archive members and matches the executed bytes', () => fixture(({ archive }) => {
  const result = verifyCloudMailboxArtifact(archive, options);
  assert.equal(result.verified, true); assert.equal(result.entry, 'index.js');
  assert.match(result.bundleSha256, /^[a-f0-9]{64}$/);
}));

test('Free archive binding checks the actual Free entry instead of the ordinary Worker', () => fixture(({ contents, archive, pack }) => {
  writeFileSync(path.join(contents, 'wrangler.toml'), 'main = "bundle/free-runtime.js"\nno_bundle = true\n');
  writeFileSync(path.join(contents, 'bundle/free-runtime.js'), script);
  rmSync(path.join(contents, 'bundle/index.js'));
  pack();
  assert.equal(verifyCloudMailboxArtifact(archive, { ...options, entry: 'free-runtime.js' }).entry, 'free-runtime.js');
  assert.throws(() => verifyCloudMailboxArtifact(archive, options), /entry differs/);
}));

test('an unrelated source, Worker, module or entry cannot borrow an archive checksum', () => {
  for (const [name, value] of [
    ['SOURCE_SHA', 'c'.repeat(40)], ['bundle/index.js', 'export default {unrelated:true};'],
    ['bundle/' + wasmName, Buffer.from([1, 2, 3])], ['wrangler.toml', 'main = "bundle/free-runtime.js"\n']
  ]) fixture(({ contents, archive, pack }) => {
    writeFileSync(path.join(contents, name), value); pack();
    assert.throws(() => verifyCloudMailboxArtifact(archive, options), /differ/);
  });
});

test('dirty sources, missing archive members and module path escapes fail closed', () => fixture(({ contents, archive, pack }) => {
  assert.throws(() => verifyCloudMailboxArtifact(archive, { ...options, sourceDirty: true }), /clean/);
  assert.throws(() => verifyCloudMailboxArtifact(archive, { ...options, wasmName: '../../outside' }), /module name/);
  rmSync(path.join(contents, 'SOURCE_SHA')); pack();
  assert.throws(() => verifyCloudMailboxArtifact(archive, options), /required candidate/);
}));
