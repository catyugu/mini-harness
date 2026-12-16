import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DomainError } from './errors.ts';

export const sha256Pattern = /^[a-f0-9]{64}$/;
export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function identity(path: string) {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n) throw new DomainError('invalid_input', 'Invalid content source');
  return [stat.dev, stat.ino, stat.ctimeNs, stat.size].join(':');
}

/** A private, sealed source for a storage transaction. The creator owns its lifetime. */
export class ContentFile {
  readonly #identity: string;
  private constructor(
    private readonly file: string,
    readonly id: string,
    readonly size: number,
    readonly prefix: Buffer,
  ) {
    this.#identity = identity(file);
    Object.freeze(this);
  }
  get path() {
    if (identity(this.file) !== this.#identity)
      throw new DomainError('invalid_input', 'Invalid attachment content identity');
    return this.file;
  }
  static async write(path: string, input: AsyncIterable<Uint8Array>, signal: AbortSignal) {
    signal.throwIfAborted();
    const handle = await open(path, 'wx', 0o600);
    const digest = createHash('sha256');
    const prefix = Buffer.alloc(12);
    let size = 0;
    try {
      const measure = new Transform({
        transform(chunk: Buffer, _encoding, next) {
          if (size < prefix.length) chunk.copy(prefix, size, 0, prefix.length - size);
          digest.update(chunk);
          size += chunk.length;
          next(null, chunk);
        },
      });
      await pipeline(input, measure, handle.createWriteStream({ flush: true }), { signal });
      signal.throwIfAborted();
      return new ContentFile(path, digest.digest('hex'), size, prefix.subarray(0, size));
    } catch (error) {
      await handle.close();
      await rm(path, { force: true });
      throw error;
    }
  }
}
