import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DomainError } from '@mini-harness/operation-error';

/** Stream into an exclusively created file in caller-owned staging. */
export async function receive(
  path: string,
  input: AsyncIterable<Uint8Array>,
  expected: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  try {
    const digest = createHash('sha256');
    const prefix = Buffer.alloc(12);
    const handle = await open(path, 'wx', 0o600);
    const output = handle.createWriteStream({ autoClose: false });
    let size = 0;
    try {
      const measure = new Transform({
        transform(chunk: Buffer, _encoding, next) {
          if (size < prefix.length) chunk.copy(prefix, size, 0, prefix.length - size);
          size += chunk.length;
          if (size > expected)
            return next(new DomainError('invalid_input', 'File exceeded its declared length'));
          digest.update(chunk);
          next(null, chunk);
        },
      });
      await pipeline(input, measure, output, { signal });
      signal.throwIfAborted();
      if (process.platform !== 'win32') await handle.chmod(0o400);
      await handle.sync();
      const stat = await handle.stat({ bigint: true });
      if (size !== expected || stat.size !== BigInt(expected))
        throw new DomainError('invalid_input', 'Upload did not match its declared length');
      return { id: digest.digest('hex'), prefix: prefix.subarray(0, size) };
    } finally {
      output.destroy();
      await handle.close();
    }
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      ['ENOSPC', 'EDQUOT', 'EFBIG'].includes(String(error.code))
    )
      throw new DomainError('unavailable', 'The host could not store this upload', { cause: error });
    throw error;
  }
}
