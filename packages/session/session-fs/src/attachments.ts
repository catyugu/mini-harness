import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  constants,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
} from 'node:fs';
import type { AttachmentSource } from '@mini-harness/sessions/persistence';
import { basename, dirname, join, relative } from 'node:path';
import { syncDirectory } from '@mini-harness/platform/json';
import { sha256Pattern } from '@mini-harness/platform/content-address';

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

export function attachmentFile(home: string, sessionId: string, id: string) {
  const directory = attachmentDirectory(home, sessionId);
  if (!directory) return;
  if (!sha256Pattern.test(id)) throw new Error('Invalid attachment path identity');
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
    return { path: file, size: info.size };
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

function verifyFile(path: string, expected: string) {
  const digest = createHash('sha256');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  const buffer = Buffer.allocUnsafe(64 * 1024);
  try {
    for (let count = readSync(fd, buffer); count > 0; count = readSync(fd, buffer))
      digest.update(buffer.subarray(0, count));
    if (digest.digest('hex') !== expected) throw new Error('Invalid attachment content identity');
  } finally {
    closeSync(fd);
  }
}

export function storeAttachments(home: string, sessionId: string, files: readonly AttachmentSource[]) {
  const created: string[] = [];
  const undo = () => {
    for (const file of created) rmSync(file, { force: true });
  };
  if (!files.length) return;
  const directory = attachmentDirectory(home, sessionId, true)!;
  try {
    for (const source of files) {
      const { id } = source;
      if (!sha256Pattern.test(id)) throw new Error('Invalid attachment identity');
      const file = 'from' in source ? attachmentFile(home, source.from.id, id) : source;
      if (!file) throw new Error('Missing original: ' + id);
      const existing = attachmentFile(home, sessionId, id);
      if (existing) {
        if (existing.size !== file.size) throw new Error('Conflicting stored attachment');
        continue;
      }
      const temp = join(directory, '.' + randomUUID() + '.tmp');
      const target = join(directory, id);
      try {
        // Native copy-on-write when available; never link originals to mutable draft storage.
        copyFileSync(file.path, temp, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
        if ('from' in source) verifyFile(temp, id);
        const handle = openSync(temp, 'r+');
        try {
          fsyncSync(handle);
        } finally {
          closeSync(handle);
        }
        renameSync(temp, target);
        created.push(target);
      } finally {
        rmSync(temp, { force: true });
      }
    }
    syncDirectory(directory);
    syncDirectory(dirname(directory));
    syncDirectory(home);
  } catch (error) {
    undo();
    throw error;
  }
}
