import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import fs from 'node:fs';
import { join } from 'node:path';
import { sha256Pattern } from '@mini-harness/platform/content-address';
import { syncDirectory } from '@mini-harness/platform/json';
import { tryLease, withLease } from '@mini-harness/platform/lease';
import { readLocalSecret, requirePrivateDirectory } from '@mini-harness/platform/local-secret';
import { detectImageMimeType } from '@mini-harness/platform/media';
import { receive } from '@mini-harness/file-upload';
import type { Attachments, StagedFile } from './index.ts';

const uuid = /^[a-f0-9-]{36}$/i;
type StagedOriginal = { directory: string; stat: fs.BigIntStats; users: number };

function stamp(stat: fs.BigIntStats, id: string) {
  if (!stat.isFile() || stat.nlink !== 1n || (stat.mode & 0o222n) !== 0n)
    throw new Error('Expected a single-link read-only original');
  return [id, stat.dev, stat.ino, stat.ctimeNs, stat.mtimeNs, stat.size].join(':');
}

function original(directory: string, id: string) {
  const identity = readLocalSecret(join(directory, 'seal'));
  const path = join(directory, 'bytes');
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
  private readonly pending = new Map<string, StagedOriginal>();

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
    signal.throwIfAborted();
    const epoch = join(this.staging, this.epoch);
    requirePrivateDirectory(epoch);
    const directory = join(epoch, randomUUID());
    fs.mkdirSync(directory, { mode: 0o700 });
    let retained = false;
    try {
      const { id, prefix, stat } = await receive(join(directory, 'bytes'), input, size, signal);
      signal.throwIfAborted();
      const existing = this.stat(id);
      if (existing && existing.size !== size) throw new Error('Conflicting original');
      let shared = this.pending.get(id);
      if (!existing && !shared) {
        fs.writeFileSync(join(directory, 'seal'), JSON.stringify(stamp(stat, id)), {
          mode: 0o400,
          flag: 'wx',
          flush: true,
        });
        syncDirectory(directory);
        this.pending.set(id, (shared = { directory, stat, users: 0 }));
        retained = true;
      }
      if (shared) shared.users++;
      return {
        id,
        size,
        imageType: detectImageMimeType(prefix),
        publish: () => this.publish(id, size, shared),
        [Symbol.dispose]: () => {
          if (!shared) return;
          if (shared.users === 1) {
            fs.rmSync(shared.directory, { recursive: true, force: true });
            this.pending.delete(id);
          } else shared.users--;
          shared = undefined;
        },
      };
    } finally {
      if (!retained) fs.rmSync(directory, { recursive: true, force: true });
    }
  }

  private publish(id: string, size: number, transfer?: StagedOriginal) {
    withLease(this.lock, () => {
      const existing = this.stat(id);
      if (existing) {
        if (existing.size !== size) throw new Error('Conflicting original');
        return;
      }
      if (!transfer) throw new Error('Missing staged original');
      const { stat, directory } = transfer;
      if (original(directory, id).identity !== stamp(stat, id))
        throw new Error('Upload changed before publication');
      fs.renameSync(directory, this.directory(id));
      syncDirectory(this.root);
    });
  }

  open(id: string) {
    const file = this.stat(id);
    if (!file) return;
    const source = fs.createReadStream(file.path, { fd: openOriginal(file) });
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
    return { size: file.size, body };
  }
}

/** Called only while the Home and all history authorities are held offline. */
export function collectOriginals(home: string, retained: ReadonlySet<string>, apply: boolean) {
  using lease = tryLease(join(home, 'attachments.lock'));
  if (!lease) throw new Error('Attachment store is active');
  const root = join(home, 'attachments'),
    staging = join(home, '.uploads');
  const present = [root, staging].map((dir) => {
    if (!fs.lstatSync(dir, { throwIfNoEntry: false })) return false;
    requirePrivateDirectory(dir);
    return true;
  });
  if (present[0] !== present[1]) throw new Error('Incomplete attachment storage');
  if (present[1]) {
    for (const name of fs.readdirSync(staging)) {
      if (!uuid.test(name)) throw new Error('Unknown attachment staging directory');
      const path = join(staging, name, 'lease');
      requirePrivateDirectory(join(staging, name));
      if (!fs.lstatSync(path).isFile()) throw new Error('Invalid attachment staging lease');
      using idle = tryLease(path);
      if (!idle) throw new Error('An attachment producer is still active');
    }
  }
  const found = new Set(present[0] ? fs.readdirSync(root) : []);
  for (const id of retained) if (!found.has(id)) throw new Error('Missing referenced original: ' + id);
  const remove: string[] = [];
  let bytes = 0;
  for (const id of found) {
    if (!sha256Pattern.test(id)) throw new Error('Unknown original in attachment store');
    const dir = join(root, id);
    const object = original(dir, id);
    if (fs.readdirSync(dir).length !== 2) throw new Error('Unknown file in attachment object: ' + id);
    if (!retained.has(id)) {
      remove.push(dir);
      bytes += object.size;
    }
  }
  if (apply && remove.length) {
    for (const dir of remove) fs.rmSync(dir, { recursive: true });
    syncDirectory(root);
  }
  return { originals: remove.length, bytes, applied: apply };
}
