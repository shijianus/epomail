import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const REFERENCE_VERSION = '1.87';
export const REFERENCE_JARS = Object.freeze([
  { name: 'bcprov-jdk18on', sha256: '12d2d3dd82a9ec15e92ec7c7943ee64f6097c6dc12c07e984f1693b77565b9aa' },
  { name: 'bcutil-jdk18on', sha256: 'af46dd381553fdc466cd0c18f8bf2144c7dbcb7337eee3e16cab15e96613ddf0' },
  { name: 'bcpg-jdk18on', sha256: 'e947b0a18f4f5fc62c925b65f0eaf5987ed3605c6f8b42147d8ac72f11351234' }
]);

export async function referenceJars(directory, { download = false } = {}) {
  if (!path.isAbsolute(directory)) throw Error('Expected an absolute reference dependency directory');
  if (download) mkdirSync(directory, { recursive: true });
  const files = [];
  for (const entry of REFERENCE_JARS) {
    const filename = `${entry.name}-${REFERENCE_VERSION}.jar`;
    const file = path.join(directory, filename);
    let bytes;
    if (existsSync(file)) bytes = readFileSync(file);
    else if (download) {
      const url = `https://repo.maven.apache.org/maven2/org/bouncycastle/${entry.name}/${REFERENCE_VERSION}/${filename}`;
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
      if (!response.ok || Number(response.headers.get('content-length')) > 16 * 1024 * 1024) throw Error('Reference download failed');
      bytes = Buffer.from(await response.arrayBuffer());
    } else throw Error('Missing reference dependency; run the explicit reference setup command');
    if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw Error('Reference dependency SHA-256 mismatch');
    if (!existsSync(file)) writeFileSync(file, bytes, { flag: 'wx' });
    files.push(file);
  }
  return files;
}
