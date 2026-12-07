import {
  closeSync,
  constants,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, relative } from 'node:path';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import {
  attachmentIdPattern,
  type SessionAttachment,
  type SessionRecord,
} from '@mini-harness/sessions/persistence';

export const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

function sessionDirectory(paths: Paths, workspaceId: string | null, create = true) {
  if (workspaceId !== null && !/^[a-f0-9]{32}$/.test(workspaceId))
    throw new Error('Invalid workspace identity');
  const expected = join(paths.home, 'sessions', workspaceId?.slice(0, 16) ?? 'unbound');
  const created = create && mkdirSync(expected, { recursive: true, mode: 0o700 });
  const physical = join(realpathSync(paths.home), 'sessions', basename(expected));
  if (
    relative(physical, realpathSync(expected)) ||
    lstatSync(dirname(expected)).isSymbolicLink() ||
    lstatSync(expected).isSymbolicLink()
  )
    throw new Error('Session directory outside managed storage');
  if (created) syncDirectory(dirname(expected));
  return expected;
}

/** Never follows a user-controlled session symlink or an aliased hardlink. */
export function nativeFile(paths: Paths, record: Pick<SessionRecord, 'id' | 'workspaceId'>, create = true) {
  if (!/^[a-f0-9-]{36}$/i.test(record.id)) throw new Error('Invalid conversation ID');
  const directory = sessionDirectory(paths, record.workspaceId, create);
  const name = record.id + '.jsonl';
  const file = join(directory, name);
  try {
    const info = lstatSync(file);
    if (
      !info.isFile() ||
      info.isSymbolicLink() ||
      info.nlink !== 1 ||
      relative(join(realpathSync(directory), name), realpathSync(file))
    )
      throw new Error('Session file outside managed storage');
  } catch (error) {
    if (!missing(error)) throw error;
  }
  return file;
}

/** A native conversation owns this directory next to its JSONL log. */
function ownedDirectory(path: string, create: boolean): string | undefined {
  if (create) {
    try {
      mkdirSync(path, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  try {
    const info = lstatSync(path);
    if (
      !info.isDirectory() ||
      info.isSymbolicLink() ||
      relative(join(realpathSync(dirname(path)), basename(path)), realpathSync(path))
    )
      throw new Error('Attachment directory outside managed storage');
    return path;
  } catch (error) {
    if (missing(error) && !create) return;
    throw error;
  }
}

export function attachmentDirectory(file: string, create = false) {
  const root = ownedDirectory(file.slice(0, -'.jsonl'.length), create);
  return root && ownedDirectory(join(root, 'attachments'), create);
}

export function deleteAttachments(file: string) {
  const root = ownedDirectory(file.slice(0, -'.jsonl'.length), false);
  if (root) rmSync(root, { recursive: true });
}

export function readAttachmentFile(directory: string, id: string): Buffer | undefined {
  if (!attachmentIdPattern.test(id)) throw new Error('Invalid attachment path identity');
  const file = join(directory, id);
  try {
    const info = lstatSync(file);
    if (
      !info.isFile() ||
      info.isSymbolicLink() ||
      info.nlink !== 1 ||
      relative(join(realpathSync(directory), id), realpathSync(file))
    )
      throw new Error('Attachment outside managed storage');
    return readFileSync(file);
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

export function storeAttachments(directory: string, files: readonly SessionAttachment[]) {
  for (const { id, bytes } of files) {
    const existing = readAttachmentFile(directory, id);
    if (existing) {
      if (!existing.equals(bytes)) throw new Error('Stored attachment content does not match its identity');
      continue;
    }
    const temporary = join(directory, randomUUID() + '.tmp');
    try {
      const fd = openSync(temporary, 'wx', 0o600);
      try {
        writeFileSync(fd, bytes);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(temporary, join(directory, id));
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}

export function syncDirectory(path: string) {
  if (process.platform === 'win32') return;
  const handle = openSync(path, constants.O_RDONLY);
  try {
    fsyncSync(handle);
  } finally {
    closeSync(handle);
  }
}
