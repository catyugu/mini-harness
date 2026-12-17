import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { sha256Pattern } from '@mini-harness/content-digest';
import { syncDirectory } from '@mini-harness/atomic-file';
import { requirePrivateDirectory } from '@mini-harness/local-secret';
import { detectImageMimeType } from '@mini-harness/image-format';
import { receive } from '@mini-harness/file-upload';
import type { Paths } from '@mini-harness/environment';
import type { Attachments } from '@mini-harness/attachments';

function directory(parent: string, name: string) {
  const path = join(parent, name);
  fs.mkdirSync(path, { recursive: true, mode: 0o700 });
  requirePrivateDirectory(path);
  syncDirectory(parent);
  return path;
}

function verifiedStream(path: string, id: string) {
  const source = fs.createReadStream(path, {
    fd: fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)),
  });
  const body = Readable.from(
    (async function* () {
      const hash = createHash('sha256');
      for await (const chunk of source) {
        hash.update(chunk);
        yield chunk;
      }
      if (hash.digest('hex') !== id) throw new Error('Original does not match its content ID');
    })(),
  );
  body.once('close', () => source.destroy());
  return body;
}

export class AttachmentStore implements Attachments {
  private readonly objects: string;
  private readonly tmp: string;

  constructor(home: Paths['home']) {
    const root = directory(directory(home, 'attachments'), 'v1');
    this.objects = directory(root, 'file-objects');
    this.tmp = directory(root, 'tmp');
  }

  stat(id: string) {
    if (!sha256Pattern.test(id)) throw new Error('Invalid content ID');
    const path = join(this.objects, id.slice(0, 2), id);
    const stat = fs.lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return;
    requirePrivateDirectory(dirname(path));
    if (!stat.isFile() || stat.mode & 0o222) throw new Error('Expected a read-only original');
    return { path, size: stat.size };
  }

  async save(input: AsyncIterable<Uint8Array>, size: number, signal: AbortSignal) {
    requirePrivateDirectory(this.tmp);
    const temporary = join(this.tmp, randomUUID());
    try {
      const { id, prefix } = await receive(temporary, input, size, signal);
      signal.throwIfAborted();
      const shard = directory(this.objects, id.slice(0, 2));
      const path = join(shard, id);
      try {
        fs.linkSync(temporary, path);
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
        if (!fs.lstatSync(path).isFile()) throw new Error('Invalid original');
        await verifiedStream(path, id).forEach(() => {}, { signal });
      }
      // Windows shares the read-only attribute across links. Drop the temporary name first.
      fs.unlinkSync(temporary);
      fs.chmodSync(path, 0o400);
      syncDirectory(shard);
      return { id, size, imageType: detectImageMimeType(prefix) };
    } catch (error) {
      fs.rmSync(temporary, { force: true });
      throw error;
    }
  }

  open(id: string) {
    const file = this.stat(id);
    if (file) return { size: file.size, body: verifiedStream(file.path, id) };
  }
}
