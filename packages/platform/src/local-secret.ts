import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import { writeJson } from './json.ts';

const windows = process.platform === 'win32';

function requirePrivateDirectory(path: string) {
  const directory = lstatSync(path);
  if (
    !directory.isDirectory() ||
    relative(path, realpathSync(path)) ||
    (!windows && (directory.uid !== process.getuid?.() || (directory.mode & 0o022) !== 0))
  )
    throw new Error(
      'MINI_HARNESS_HOME must be owned by the current user and protected against other users writing to it',
    );
}

export function readLocalSecret(file: string): string | undefined {
  requirePrivateDirectory(dirname(file));
  const before = lstatSync(file, { throwIfNoEntry: false });
  if (!before) return;
  if (
    !before.isFile() ||
    before.nlink !== 1 ||
    before.size > 8192 ||
    (!windows && (before.uid !== process.getuid?.() || (before.mode & 0o077) !== 0))
  )
    throw new Error('Local secret must be a private file owned by the current user');
  let handle: number;
  try {
    handle = openSync(file, constants.O_RDONLY | (windows ? 0 : constants.O_NOFOLLOW));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  try {
    const actual = fstatSync(handle);
    if (
      actual.ino !== before.ino ||
      actual.dev !== before.dev ||
      actual.size !== before.size ||
      relative(file, realpathSync(file))
    )
      throw new Error('Local secret file changed while opening');
    const stored: unknown = JSON.parse(readFileSync(handle, 'utf8'));
    if (typeof stored !== 'string') throw new Error('Invalid local secret');
    return windows ? protectLocal('Unprotect', Buffer.from(stored, 'base64')).toString('utf8') : stored;
  } finally {
    closeSync(handle);
  }
}

export function writeLocalSecret(file: string, secret: string): void {
  requirePrivateDirectory(dirname(file));
  writeJson(file, windows ? protectLocal('Protect', Buffer.from(secret)).toString('base64') : secret);
}

export function protectLocal(operation: 'Protect' | 'Unprotect', value: Buffer) {
  const script =
    '$ErrorActionPreference = "Stop"; Add-Type -AssemblyName System.Security; ' +
    '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd()); ' +
    '$result = [System.Security.Cryptography.ProtectedData]::' +
    operation +
    '($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); ' +
    '[Console]::Out.Write([Convert]::ToBase64String($result))';
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    input: value.toString('base64'),
    encoding: 'utf8',
    timeout: 10000,
    windowsHide: true,
  });
  if (result.status !== 0 || !result.stdout?.length)
    throw new Error('Windows could not access protected data for the current user');
  return Buffer.from(result.stdout, 'base64');
}
