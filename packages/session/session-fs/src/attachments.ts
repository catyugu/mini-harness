import { readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { syncDirectory, writeAtomic } from '@mini-harness/platform/json';
import { sha256Pattern, type HashedBytes } from '@mini-harness/platform/content-address';
import { storageDirectory, storedFile } from './storage.ts';

export function attachmentDirectory(home: string, id: string, create = false) {
  return storageDirectory(home, 'attachments', id, create);
}

export function deleteAttachments(home: string, id: string) {
  const directory = attachmentDirectory(home, id);
  if (directory) {
    rmSync(directory, { recursive: true });
    syncDirectory(dirname(directory));
  }
}

export function readAttachmentFile(directory: string, id: string): Buffer | undefined {
  if (!sha256Pattern.test(id)) throw new Error('Invalid attachment path identity');
  const file = storedFile(directory, id);
  if (file) return readFileSync(file);
}

export function storeAttachments(home: string, sessionId: string, files: readonly HashedBytes[]) {
  const directory = attachmentDirectory(home, sessionId, true)!;
  for (const { id, bytes } of files) {
    const existing = readAttachmentFile(directory, id);
    if (existing) {
      if (!existing.equals(bytes)) throw new Error('Stored attachment content does not match its identity');
      continue;
    }
    writeAtomic(join(directory, id), bytes);
  }
  syncDirectory(directory);
}
