import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import { writeJson } from '@mini-harness/json-file';

const windows = process.platform === 'win32';

export function requirePrivateDirectory(path: string) {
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
    return stored;
  } finally {
    closeSync(handle);
  }
}

export function writeLocalSecret(file: string, secret: string): void {
  requirePrivateDirectory(dirname(file));
  writeJson(file, secret);
}
