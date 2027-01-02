// Build a canonical release archive from a clean checkout and its Wrangler dry-run.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { candidateConfig } from './candidate-config.mjs';
import { readCandidateRuntime } from './lib/candidate-runtime.mjs';

const { values, positionals: [worker, output, expectedSha] } = parseArgs({ allowPositionals: true,
  options: { runtime: { type: 'string', default: 'stateless' } } });
if (!['stateless', 'durable'].includes(values.runtime)) throw new Error('Unexpected candidate runtime');
const entry = values.runtime === 'durable' ? 'free-runtime.js' : 'index.js';
const configSource = values.runtime === 'durable' ? 'wrangler-free.toml' : 'wrangler.toml';
if (!worker || !output || !/^[0-9a-f]{40}$/.test(expectedSha ?? '')) {
  throw new Error('Usage from repository root: node scripts/package-candidate.mjs <wrangler-outdir> <new-output-directory> <commit-sha> [--runtime stateless|durable]');
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const root = realpathSync.native(git('rev-parse', '--show-toplevel').trim());
// Git may expand a Windows 8.3 checkout path retained by Node and Wrangler.
const checkout = realpathSync.native(process.cwd()) === root ? process.cwd() : root;
const dist = path.join(root, 'mail-worker/dist');
const dest = path.resolve(output);
function verifyCheckout() {
  if (git('rev-parse', 'HEAD').trim() !== expectedSha || git('status', '--porcelain', '-z')) {
    throw new Error('Candidate requires the exact clean Git checkout');
  }
}
function regularTree(directory) {
  if (!lstatSync(directory).isDirectory()) throw new Error('Expected a build directory');
  const result = [];
  function walk(prefix) {
    for (const entry of readdirSync(path.join(directory, prefix), { withFileTypes: true })) {
      const name = path.posix.join(prefix, entry.name);
      if (entry.isDirectory()) walk(name);
      else if (entry.isFile()) result.push(name);
      else throw new Error('Unexpected link or special file in build output');
    }
  }
  walk('');
  return result;
}
function insideCheckout(relative) {
  return relative && !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative);
}
function sourcePath(filename) {
  // Reject lexical escapes before consulting the filesystem, even when a link
  // outside the checkout would lead back into it.
  if (!insideCheckout(path.relative(root, filename)) && !insideCheckout(path.relative(checkout, filename))) {
    throw new Error('Worker source map refers outside the candidate checkout');
  }
  // Wrangler may already have removed a generated source, so resolve its nearest
  // existing ancestor rather than requiring the entire source tree to exist.
  let base = filename;
  while (!lstatSync(base, { throwIfNoEntry: false })) {
    const parent = path.dirname(base);
    if (parent === base) throw new Error('Worker source map refers outside the candidate checkout');
    base = parent;
  }
  return path.join(realpathSync.native(base), path.relative(base, filename));
}
function canonicalMap(filename) {
  const map = JSON.parse(readFileSync(filename, 'utf8'));
  const sourceBase = path.resolve(path.dirname(path.resolve(filename)), map.sourceRoot || '');
  map.sources = map.sources.map(source => {
    if (/^https?:\/\//.test(source)) {
      const url = new URL(source);
      if (url.username || url.password || url.search) throw new Error('Unexpected credentials or query in source-map URL');
      return source;
    }
    // Wrangler can emit a native absolute drive path on Windows. It must
    // still pass sourcePath's checkout containment and realpath checks.
    if (/^[a-z][\w+.-]*:/i.test(source) && !path.isAbsolute(source)) throw new Error('Unexpected source-map URL scheme');
    const relative = path.relative(root, sourcePath(path.resolve(sourceBase, source)));
    if (!insideCheckout(relative)) {
      throw new Error('Worker source map refers outside the candidate checkout');
    }
    return relative.split(path.sep).join('/');
  });
  if (map.file) map.file = path.basename(map.file);
  map.sourceRoot = '';
  return JSON.stringify(map) + '\n';
}
function staticInputs() {
  const expected = new Set(['index.html', 'login/index.html', 'manifest.webmanifest', 'registerSW.js', 'sw.js']);
  for (const match of readFileSync(path.join(dist, 'sw.js'), 'utf8').matchAll(/\b(workbox-[a-f0-9]{8})\b/g)) expected.add(match[1] + '.js');
  const manifests = new Set();
  for (const [source, prefix] of [['mail-vue/public/', ''], ['temp_login_ui/public/', 'login/']]) {
    const manifest = prefix + '.vite/manifest.json';
    manifests.add(manifest);
    const document = JSON.parse(readFileSync(path.join(dist, manifest), 'utf8'));
    if (!document['index.html']?.isEntry) throw new Error('Missing Vite entry in ' + manifest);
    for (const item of Object.values(document)) {
      for (const file of [item.file, ...(item.assets || []), ...(item.css || [])]) {
        if (expected.has(prefix + file)) continue;
        if (!/^assets\/[\w.-]+\.(?:js|css|svg|png|webp|gif|jpe?g|avif|woff2?|ttf|otf|ico|wasm)$/i.test(file)) {
          throw new Error('Unexpected generated asset in ' + manifest);
        }
        expected.add(prefix + file);
      }
    }
    for (const tracked of git('ls-files', '-z', '--', source).split('\0').filter(Boolean)) {
      const publicName = tracked.slice(source.length);
      if (!lstatSync(path.join(root, tracked)).isFile()) throw new Error('Expected a tracked regular public asset');
      if (publicName.split('/').some(part => part.startsWith('.')) || !(publicName === '_headers' || /\.(?:js|css|ts|svg|png|webp|jpe?g|woff2?|ico|md|txt)$/i.test(publicName))) {
        throw new Error('Unexpected file type in tracked public assets');
      }
      const name = prefix + publicName;
      if (!readFileSync(path.join(root, tracked)).equals(readFileSync(path.join(dist, name)))) throw new Error('Public asset differs from its source: ' + name);
      expected.add(name);
    }
  }
  return { expected, manifests };
}
verifyCheckout();
if (existsSync(dest)) throw new Error('Choose a new candidate output directory');
const rawFiles = regularTree(worker);
const isBundledWasm = file => /^[0-9a-f]{40}-pbkdf2-sha256\.wasm$/.test(file);
if (!rawFiles.includes(entry) || !rawFiles.includes(entry + '.map') || rawFiles.some(file => ![entry, entry + '.map', 'README.md'].includes(file) && !isBundledWasm(file))) {
  throw new Error('Unexpected Wrangler outputs');
}
const wasmModules = rawFiles.filter(isBundledWasm);
if (wasmModules.length > 1) throw new Error('Unexpected duplicate Worker accelerator');
for (const file of wasmModules) {
  const sourceWasm = path.join(root, 'mail-worker/src/utils/pbkdf2-sha256.wasm');
  if (!existsSync(sourceWasm) || !git('ls-files', '--', 'mail-worker/src/utils/pbkdf2-sha256.wasm').trim()
      || !readFileSync(sourceWasm).equals(readFileSync(path.join(worker, file)))) {
    throw new Error('Worker accelerator differs from its tracked source');
  }
}
const allStatic = regularTree(dist);
const { expected, manifests } = staticInputs();
if (allStatic.length !== expected.size + manifests.size || allStatic.some(file => !expected.has(file) && !manifests.has(file))) {
  throw new Error('Static output does not match the Vite manifests, PWA files and tracked public assets');
}
const tmp = mkdtempSync(path.join(path.dirname(dest), '.candidate-build-'));
try {
  const stage = path.join(tmp, 'contents');
  const publish = path.join(tmp, 'result');
  mkdirSync(path.join(stage, 'bundle'), { recursive: true });
  mkdirSync(publish);
  copyFileSync(path.join(worker, entry), path.join(stage, 'bundle', entry));
  for (const file of wasmModules) copyFileSync(path.join(worker, file), path.join(stage, 'bundle', file));
  writeFileSync(path.join(stage, 'bundle', entry + '.map'), canonicalMap(path.join(worker, entry + '.map')));
  writeFileSync(path.join(stage, 'wrangler.toml'), candidateConfig(readFileSync(path.join(root, 'mail-worker', configSource), 'utf8'), { entry }));
  if (readCandidateRuntime(stage).runtime !== values.runtime) throw new Error('Candidate runtime differs from the selected build');
  writeFileSync(path.join(stage, 'SOURCE_SHA'), expectedSha + '\n');
  for (const name of expected) {
    const to = path.join(stage, 'dist', name);
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(path.join(dist, name), to);
  }
  const archive = 'epomail-candidate.tar.gz';
  const archivePath = path.join(publish, archive);
  // GNU tar interprets C: as a remote host. Both directories share the same
  // temporary parent; pass only a local relative archive name to tar.
  const localArchive = path.relative(stage, archivePath).split(path.sep).join('/');
  execFileSync('tar', ['--format=gnu', '--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner', '--mode=a=,u+rw,go+r,a+X',
    '--use-compress-program=gzip -n -9', '-cf', localArchive, '.'], { cwd: stage, env: { ...process.env, LC_ALL: 'C', TAR_OPTIONS: '', GZIP: '' } });
  const hash = createHash('sha256').update(readFileSync(archivePath)).digest('hex');
  writeFileSync(archivePath + '.sha256', hash + '  ' + archive + '\n');
  verifyCheckout();
  renameSync(publish, dest);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
