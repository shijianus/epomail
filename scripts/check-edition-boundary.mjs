import { spawnSync } from 'node:child_process';

// The first PQC proposal is an immutable boundary, including its descendants.
const pqcRoot = '1f3dfed690911016253701e898a2e8d09bd13cf7';
const git = (...args) => {
  const result = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`Cannot inspect repository: git ${args[0]}`);
  return result.stdout.trim();
};

try {
  const [target, source = 'HEAD', ...extra] = process.argv.slice(2);
  if (!target || extra.length) throw new Error('Usage: node scripts/check-edition-boundary.mjs <target-branch> [source-commit]');
  const edition = target.startsWith('pqc/') ? 'pqc' :
    ['master', 'main'].includes(target) || target.startsWith('release/') ? 'free' : null;
  if (!edition) throw new Error('Target must be master, main, release/* or pqc/*');
  if (git('rev-parse', '--is-shallow-repository') !== 'false') throw new Error('Full history is required');
  const sha = git('rev-parse', '--verify', `${source}^{commit}`);
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Invalid source commit');
  const manifest = JSON.parse(git('show', `${sha}:.epomail-edition.json`));
  if (manifest.schema !== 1 || manifest.edition !== edition) throw new Error(`Source edition must be ${edition}`);
  if (edition === 'free') {
    const knownRoot = spawnSync('git', ['cat-file', '-e', `${pqcRoot}^{commit}`], { stdio: 'ignore' });
    if (knownRoot.error) throw knownRoot.error;
    if (knownRoot.status === 0) {
      const ancestor = spawnSync('git', ['merge-base', '--is-ancestor', pqcRoot, sha], { stdio: 'ignore' });
      if (ancestor.error || ![0, 1].includes(ancestor.status)) throw new Error('Cannot verify PQC ancestry');
      if (ancestor.status === 0) throw new Error('PQC history cannot enter the free release chain');
    }
    const paths = git('ls-tree', '-r', '--name-only', sha).split('\n');
    const dedicated = /(^|[\/._-])pqc([\/._-]|$)|(?:transport-security|attachment-protection|TransportSecurity)/i;
    const blocked = paths.filter(path => dedicated.test(path));
    if (blocked.length) throw new Error(`PQC files cannot enter the free release chain: ${blocked.join(', ')}`);
    for (const path of ['package.json', 'mail-worker/package.json', 'mail-vue/package.json', 'temp_login_ui/package.json']) {
      const pkg = JSON.parse(git('show', `${sha}:${path}`));
      for (const section of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
        if (Object.hasOwn(pkg[section] ?? {}, 'openpgp')) throw new Error(`PQC research dependency in ${path}`);
      }
    }
  }
  console.log(`Edition boundary PASS: ${target} accepts ${edition} source ${sha}`);
} catch (error) {
  console.error(`Edition boundary BLOCKED: ${error.message}`);
  process.exitCode = 1;
}
