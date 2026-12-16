import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ContentFile } from '@mini-harness/platform/content-address';
import { DomainError } from '@mini-harness/platform/errors';
import { requirePrivateDirectory } from '@mini-harness/platform/local-secret';

export function openStorage(home: string) {
  const root = join(home, '.uploads');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  requirePrivateDirectory(root);
  const directory = mkdtempSync(join(root, 'draft-'));
  return {
    async write(input: AsyncIterable<Uint8Array>, expected: number, signal: AbortSignal) {
      async function* declaredLength() {
        let size = 0;
        for await (const chunk of input) {
          signal.throwIfAborted();
          size += chunk.byteLength;
          if (size > expected) throw new DomainError('invalid_input', 'File exceeded its declared length');
          yield chunk;
        }
        if (size !== expected)
          throw new DomainError('invalid_input', 'File did not match its declared length');
      }
      try {
        return await ContentFile.write(join(directory, randomUUID()), declaredLength(), signal);
      } catch (error) {
        if (error instanceof Error && 'code' in error) {
          if (error.code === 'ENOSPC' || error.code === 'EDQUOT')
            throw new DomainError('unavailable', 'Not enough storage space for this upload', {
              cause: error,
            });
          if (error.code === 'EFBIG')
            throw new DomainError('unavailable', 'The host filesystem refused this file size', {
              cause: error,
            });
        }
        throw error;
      }
    },
    close() {
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
