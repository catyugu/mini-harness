import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { open } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DomainError } from '@mini-harness/platform/errors';
import { requirePrivateDirectory } from '@mini-harness/platform/local-secret';

async function write(path: string, input: AsyncIterable<Uint8Array>, expected: number, signal: AbortSignal) {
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
    await handle.chmod(0o400);
    await handle.sync();
    const stat = await handle.stat({ bigint: true });
    if (size !== expected || stat.size !== BigInt(expected))
      throw new DomainError('invalid_input', 'Upload did not match its declared length');
    return { id: digest.digest('hex'), size, prefix: prefix.subarray(0, size), stat };
  } finally {
    output.destroy();
    await handle.close();
  }
}

/** Owns one private temporary transfer until the consumer atomically adopts it or disposes it. */
export async function receive(
  staging: string,
  input: AsyncIterable<Uint8Array>,
  size: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  requirePrivateDirectory(staging);
  const name = randomUUID();
  const directory = join(staging, name);
  const path = join(directory, name);
  const discard = () => rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { mode: 0o700 });
  try {
    return { ...(await write(path, input, size, signal)), name, directory, path, [Symbol.dispose]: discard };
  } catch (error) {
    discard();
    if (
      error instanceof Error &&
      'code' in error &&
      ['ENOSPC', 'EDQUOT', 'EFBIG'].includes(String(error.code))
    )
      throw new DomainError('unavailable', 'The host could not store this upload', { cause: error });
    throw error;
  }
}
