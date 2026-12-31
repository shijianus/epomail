import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/create-recovery-dir.sh', import.meta.url));
const windows = process.platform === 'win32';

function allocate(backupRoot) {
  const dir = execFileSync('bash', [script, backupRoot], { encoding: 'utf8' }).trim();
  // The script reports a Bash path, e.g. /c/Users/... under Git Bash.
  return windows ? execFileSync('cygpath', ['-aw', '--', dir], { encoding: 'utf8' }).trim() : dir;
}

function assertPrivate(path) {
  if (windows) {
    // Node's Windows mode bits do not represent NTFS access rights. Check the
    // protected DACL: one full-control allow entry for self, inherited by files and directories.
    const access = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
      $acl = Get-Acl -LiteralPath $env:EPOMAIL_TEST_DIR
      $acl.GetSecurityDescriptorSddlForm('Access').Replace($sid, 'SELF')
    `], { encoding: 'utf8', env: { ...process.env, EPOMAIL_TEST_DIR: path } });
    assert.match(access.trim(), /^D:P(?:AI)?\(A;OICI;FA;;;SELF\)$/);
  } else {
    assert.equal(statSync(path).mode & 0o777, 0o700);
  }
}

test('recovery directories are private, unique and physically outside Git', () => {
  const root = mkdtempSync(join(tmpdir(), 'epomail-recovery-'));
  try {
    const repo = join(root, 'source');
    execFileSync('git', ['init', '--quiet', repo]);
    const subdir = join(repo, 'nested');
    mkdirSync(subdir);
    const alias = join(root, 'link-to-source');
    symlinkSync(subdir, alias, windows ? 'junction' : 'dir');
    assert.ok(lstatSync(alias).isSymbolicLink());
    assert.equal(realpathSync.native(alias), realpathSync.native(subdir));
    for (const path of [repo, subdir, alias, join(root, 'missing')]) {
      const result = spawnSync('bash', [script, path], { encoding: 'utf8' });
      assert.ifError(result.error);
      assert.notEqual(result.status, 0);
      if (path !== join(root, 'missing')) assert.match(result.stderr, /outside Git repositories/);
    }
    assert.deepEqual(readdirSync(subdir), []);
    const backupRoot = join(root, 'private backups');
    mkdirSync(backupRoot);
    const first = allocate(backupRoot);
    const second = allocate(backupRoot);
    assert.notEqual(first, second);
    for (const path of [first, second]) {
      assert.ok(lstatSync(path).isDirectory());
      assert.equal(dirname(realpathSync.native(path)), realpathSync.native(backupRoot));
      assertPrivate(path);
    }
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    assert.equal(existsSync(root), false);
  }
});
