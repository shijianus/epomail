import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';

// Inspect members through stdout; never extract an archive into the checkout
// or allow archive paths/symlinks to write to the filesystem.
export function verifyCloudMailboxArtifact(artifact, { sourceSha, sourceDirty, entry, script, wasmName, wasm }) {
  if (!/^[0-9a-f]{40}$/.test(sourceSha || '') || sourceDirty !== false) throw Error('Artifact binding requires a clean source commit');
  if (!['index.js', 'free-runtime.js'].includes(entry) || !/^[0-9a-f]{40}-pbkdf2-sha256\.wasm$/.test(wasmName || '')) {
    throw Error('Unexpected artifact module name');
  }
  const archive = path.resolve(artifact);
  const member = (name, maxBuffer) => {
    try {
      // GNU tar treats a Windows drive colon as a remote archive host.
      return execFileSync('tar', ['-xOf', path.basename(archive), './' + name], {
        cwd: path.dirname(archive), maxBuffer, timeout: 15000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch { throw Error('Cannot read the required candidate archive member'); }
  };
  if (member('SOURCE_SHA', 128).toString('utf8').trim() !== sourceSha) throw Error('Archive source differs from the cloud probe source');
  const config = member('wrangler.toml', 65536).toString('utf8');
  const mains = [...config.matchAll(/^main\s*=\s*["']([^"']+)["']\s*(?:#.*)?$/gm)];
  if (mains.length !== 1 || mains[0][1] !== 'bundle/' + entry) throw Error('Archive entry differs from the measured runtime');
  if (!member('bundle/' + entry, 16 * 1024 * 1024).equals(script)) throw Error('Archive Worker bytes differ from the measured bundle');
  if (!member('bundle/' + wasmName, 1024 * 1024).equals(wasm)) throw Error('Archive module bytes differ from the measured bundle');
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  return { verified: true, entry, bundleSha256: hash(script), wasmSha256: hash(wasm) };
}
