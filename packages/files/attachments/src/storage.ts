import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { join } from 'node:path';
import { sha256, sha256Pattern } from '@mini-harness/platform/content-address';
import { syncDirectory } from '@mini-harness/platform/json';
import { tryLease, withLease } from '@mini-harness/platform/lease';
import { readLocalSecret, requirePrivateDirectory } from '@mini-harness/platform/local-secret';
import { detectImageMimeType } from '@mini-harness/platform/media';
import { receive } from '@mini-harness/file-upload/receive';
import type { Attachments, StagedFile } from './index.ts';

const uuid = /^[a-f0-9-]{36}$/i;
type Transfer = Awaited<ReturnType<typeof receive>>;

function stamp(stat: fs.BigIntStats, id: string) {
  if (!stat.isFile() || stat.nlink !== 1n || (stat.mode & 0o222n) !== 0n)
    throw new Error('Expected a single-link read-only original');
  return [id, stat.dev, stat.ino, stat.ctimeNs, stat.mtimeNs, stat.size].join(':');
}

function original(directory: string, id: string) {
  const [name, identity] = readLocalSecret(join(directory, 'seal'))?.split('\n') ?? [];
  if (!name || !uuid.test(name)) throw new Error('Invalid original name');
  const path = join(directory, name);
  const stat = fs.lstatSync(path, { bigint: true });
  if (stamp(stat, id) !== identity) throw new Error('Original changed outside the attachment store');
  return { path, identity, id, size: Number(stat.size) };
}

function openOriginal({ path, identity, id }: ReturnType<typeof original>) {
  const fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    if (stamp(fs.fstatSync(fd, { bigint: true }), id) !== identity)
      throw new Error('Original replaced while opening');
    return fd;
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
}

export class AttachmentStore implements Attachments {
  private readonly root: string;
  private readonly staging: string;
  private readonly lock: string;
  private readonly epoch = randomUUID();
  private readonly lease: Disposable;
  private readonly pending = new Map<string, { transfer: Transfer; users: number }>();

  constructor(home: string) {
    this.root = join(home, 'attachments');
    this.staging = join(home, '.uploads');
    this.lock = join(home, 'attachments.lock');
    for (const path of [this.root, this.staging]) {
      if (fs.mkdirSync(path, { recursive: true, mode: 0o700 })) syncDirectory(home);
      requirePrivateDirectory(path);
    }
    this.lease = withLease(this.lock, () => {
      // Reap only private staging directories whose process no longer owns its lease.
      for (const name of fs.readdirSync(this.staging)) {
        if (!uuid.test(name)) continue;
        const path = join(this.staging, name);
        requirePrivateDirectory(path);
        const lease = tryLease(join(path, 'lease'));
        if (!lease) continue;
        lease[Symbol.dispose]();
        fs.rmSync(path, { recursive: true });
      }
      const path = join(this.staging, this.epoch);
      fs.mkdirSync(path, { mode: 0o700 });
      const lease = tryLease(join(path, 'lease'));
      if (!lease) throw new Error('Upload directory is busy');
      return lease;
    });
  }

  close() {
    this.lease[Symbol.dispose]();
    withLease(this.lock, () => fs.rmSync(join(this.staging, this.epoch), { recursive: true, force: true }));
  }

  private directory(id: string) {
    if (!sha256Pattern.test(id)) throw new Error('Invalid content ID');
    requirePrivateDirectory(this.root);
    return join(this.root, id);
  }

  stat(id: string) {
    const directory = this.directory(id);
    if (fs.lstatSync(directory, { throwIfNoEntry: false })) return original(directory, id);
  }

  async stage(input: AsyncIterable<Uint8Array>, size: number, signal: AbortSignal): Promise<StagedFile> {
    const file = await receive(join(this.staging, this.epoch), input, size, signal);
    const { id, prefix } = file;
    let shared = this.pending.get(id);
    try {
      signal.throwIfAborted();
      const existing = this.stat(id);
      if (existing && existing.size !== size) throw new Error('Conflicting original');
      if (!existing && !shared) {
        fs.writeFileSync(
          join(file.directory, 'seal'),
          JSON.stringify(file.name + '\n' + stamp(file.stat, id)),
          {
            mode: 0o400,
            flag: 'wx',
            flush: true,
          },
        );
        syncDirectory(file.directory);
        shared = { transfer: file, users: 0 };
        this.pending.set(id, shared);
      }
      if (shared) shared.users++;
    } finally {
      if (shared?.transfer !== file) file[Symbol.dispose]();
    }
    const release = () => {
      if (!shared) return;
      if (shared.users === 1) {
        shared.transfer[Symbol.dispose]();
        this.pending.delete(id);
      } else shared.users--;
      shared = undefined;
    };
    return {
      id,
      size,
      imageType: detectImageMimeType(prefix),
      publish: () => this.publish(id, size, shared?.transfer),
      [Symbol.dispose]: release,
    };
  }

  private publish(id: string, size: number, transfer?: Transfer) {
    withLease(this.lock, () => {
      const existing = this.stat(id);
      if (existing) {
        if (existing.size !== size) throw new Error('Conflicting original');
        return;
      }
      if (!transfer) throw new Error('Missing staged original');
      const { path, stat, directory } = transfer;
      const staged = original(directory, id);
      if (staged.path !== path || staged.identity !== stamp(stat, id))
        throw new Error('Upload changed before publication');
      fs.renameSync(directory, this.directory(id));
      syncDirectory(this.root);
    });
  }

  open(id: string) {
    const file = this.stat(id);
    if (file) return { size: file.size, body: fs.createReadStream(file.path, { fd: openOriginal(file) }) };
  }

  read(id: string) {
    const file = this.stat(id);
    if (!file) return;
    const fd = openOriginal(file);
    try {
      const bytes = fs.readFileSync(fd);
      if (sha256(bytes) !== id) throw new Error('Original does not match its content ID');
      return bytes;
    } finally {
      fs.closeSync(fd);
    }
  }
}
