import {
  closeSync,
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
import { syncDirectory } from '@mini-harness/platform/json';
import { attachmentIdPattern, type SessionAttachment } from './persistence.ts';

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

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

export function attachmentDirectory(home: string, id: string, create = false) {
  const root = ownedDirectory(join(home, 'attachments'), create);
  return root ? ownedDirectory(join(root, id), create) : undefined;
}

export function deleteAttachments(home: string, id: string) {
  const directory = attachmentDirectory(home, id);
  if (directory) {
    rmSync(directory, { recursive: true });
    syncDirectory(dirname(directory));
  }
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

export function storeAttachments(home: string, sessionId: string, files: readonly SessionAttachment[]) {
  const directory = attachmentDirectory(home, sessionId, true)!;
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
  syncDirectory(directory);
  syncDirectory(dirname(directory));
  syncDirectory(home);
}
