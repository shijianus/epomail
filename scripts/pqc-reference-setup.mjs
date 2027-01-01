import path from 'node:path';
import { referenceJars, REFERENCE_VERSION } from './lib/pqc-reference.mjs';
const [directory, confirmation] = process.argv.slice(2);
if (!directory || confirmation !== '--download' || process.argv.length !== 4) {
  throw Error('Usage: node scripts/pqc-reference-setup.mjs <absolute-cache-directory> --download');
}
const files = await referenceJars(path.resolve(directory), { download: true });
console.log(JSON.stringify({ implementation: `Bouncy Castle ${REFERENCE_VERSION}`, verifiedJars: files.length }));
