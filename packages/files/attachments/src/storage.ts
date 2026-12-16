import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { basename, join } from 'node:path';
import { sha256, sha256Pattern } from '@mini-harness/platform/content-address';
import { DomainError } from '@mini-harness/platform/errors';
import { syncDirectory } from '@mini-harness/platform/json';
import { tryLease, withLease } from '@mini-harness/platform/lease';
import { readLocalSecret, requirePrivateDirectory } from '@mini-harness/platform/local-secret';
import type { Sessions, SessionResource } from '@mini-harness/sessions';
import type { Attachments, DraftAttachment } from './index.ts';
import { receive } from './stream.ts';

const uuid = /^[a-f0-9-]{36}$/i;
const marker = /^([ds])\.([a-f0-9-]{36})\.([a-f0-9-]{36})$/i;
const privateFile = { flag: 'wx', mode: 0o600 } as const;

function stamp(stat: fs.BigIntStats, id: string) {
  if (!stat.isFile() || stat.nlink !== 1n || (stat.mode & 0o222n) !== 0n)
    throw new Error('Expected a single-link read-only original');
  return [id, stat.dev, stat.ino, stat.ctimeNs, stat.mtimeNs, stat.size].join(':');
}

function original(directory: string) {
  const [name, identity] = readLocalSecret(join(directory, 'seal'))?.split('\n') ?? [];
  if (!name || !uuid.test(name)) throw new Error('Invalid original name');
  const path = join(directory, name);
  const stat = fs.lstatSync(path, { bigint: true });
  const id = basename(directory);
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
  private readonly drafts = new Map<SessionResource, string>();

  constructor(
    home: string,
    private readonly sessions: Sessions,
  ) {
    this.root = join(home, 'attachments');
    this.staging = join(home, '.uploads');
    this.lock = join(home, 'attachments.lock');
    for (const path of [this.root, this.staging]) {
      if (fs.mkdirSync(path, { recursive: true, mode: 0o700 })) syncDirectory(home);
      requirePrivateDirectory(path);
    }
    this.lease = withLease(this.lock, () => {
      const path = join(this.staging, this.epoch);
      fs.mkdirSync(path, { mode: 0o700 });
      const lease = tryLease(join(path, 'lease'));
      if (!lease) throw new Error('Upload directory is busy');
      return lease;
    });
  }

  close() {
    try {
      for (const [ref, key] of this.drafts) this.drop(this.directory(ref.id), [key]);
      this.drafts.clear();
    } finally {
      this.lease[Symbol.dispose]();
      withLease(this.lock, () => fs.rmSync(join(this.staging, this.epoch), { recursive: true, force: true }));
    }
  }

  private directory(id: string) {
    if (!sha256Pattern.test(id)) throw new Error('Invalid content ID');
    requirePrivateDirectory(this.root);
    return join(this.root, id);
  }

  private owners(directory: string) {
    if (!fs.lstatSync(directory, { throwIfNoEntry: false })) return [];
    requirePrivateDirectory(directory);
    return fs.readdirSync(directory).filter((name) => marker.test(name));
  }

  // Each marker belongs to one activation. A recovery pass can never remove a newer writer's claim.
  recover() {
    for (const epoch of fs.readdirSync(this.staging)) {
      if (!uuid.test(epoch) || epoch === this.epoch) continue;
      withLease(this.lock, () => {
        const path = join(this.staging, epoch);
        if (!fs.lstatSync(path, { throwIfNoEntry: false })) return;
        requirePrivateDirectory(path);
        const lease = tryLease(join(path, 'lease'));
        if (!lease) return;
        lease[Symbol.dispose]();
        fs.rmSync(path, { recursive: true });
      });
    }
    const referenced = new Map<string, ReadonlySet<string>>();
    for (const id of fs.readdirSync(this.root).filter((name) => sha256Pattern.test(name))) {
      const directory = this.directory(id);
      const owners = withLease(this.lock, () => this.owners(directory));
      const stale = owners.filter((name) => {
        const [, kind, epoch, owner] = marker.exec(name)!;
        if (fs.lstatSync(join(this.staging, epoch!), { throwIfNoEntry: false })) return false;
        if (kind === 'd') return true;
        if (this.sessions.logError(owner!)) return false;
        let ids = referenced.get(owner!);
        if (!ids) {
          try {
            ids = this.sessions.historyPosition(owner!)?.resources() ?? new Set<string>();
            referenced.set(owner!, ids);
          } catch (error) {
            // A damaged log cannot prove that its resources are abandoned.
            if (this.sessions.logError(owner!)) return false;
            throw error;
          }
        }
        return !ids.has(id);
      });
      if (!owners.length || stale.length) this.drop(directory, stale);
    }
  }

  private drop(directory: string, names: string[]) {
    withLease(this.lock, () => {
      if (!fs.lstatSync(directory, { throwIfNoEntry: false })) return;
      if (this.owners(directory).some((owner) => !names.includes(owner))) {
        for (const name of names) fs.rmSync(join(directory, name), { force: true });
        syncDirectory(directory);
        return;
      }
      original(directory);
      const retired = join(this.staging, this.epoch, randomUUID());
      fs.renameSync(directory, retired);
      syncDirectory(this.root);
      fs.rmSync(retired, { recursive: true });
    });
  }

  release(ids: readonly string[]) {
    const selected = new Set(ids);
    for (const id of fs.readdirSync(this.root).filter((name) => sha256Pattern.test(name))) {
      const directory = this.directory(id);
      const names = withLease(this.lock, () =>
        this.owners(directory).filter((name) => name.startsWith('s.') && selected.has(name.slice(-36))),
      );
      if (names.length) this.drop(directory, names);
    }
  }

  async stage(input: AsyncIterable<Uint8Array>, size: number, signal: AbortSignal) {
    signal.throwIfAborted();
    const token = randomUUID();
    const pending = join(this.staging, this.epoch, token);
    const path = join(pending, token);
    const key = 'd.' + this.epoch + '.' + token;
    requirePrivateDirectory(join(this.staging, this.epoch));
    fs.mkdirSync(pending, { mode: 0o700 });
    try {
      const { stat, ...info } = await receive(path, input, size, signal);
      signal.throwIfAborted();
      const directory = this.directory(info.id);
      withLease(this.lock, () => {
        requirePrivateDirectory(pending);
        const identity = stamp(stat, info.id);
        if (stamp(fs.lstatSync(path, { bigint: true }), info.id) !== identity)
          throw new Error('Upload changed before publication');
        if (fs.lstatSync(directory, { throwIfNoEntry: false })) {
          if (original(directory).size !== size) throw new Error('Conflicting original');
          fs.writeFileSync(join(directory, key), '', privateFile);
          return;
        }
        fs.writeFileSync(join(pending, 'seal'), JSON.stringify(token + '\n' + identity), {
          flag: 'wx',
          mode: 0o400,
          flush: true,
        });
        fs.writeFileSync(join(pending, key), '', privateFile);
        syncDirectory(pending);
        fs.renameSync(pending, directory);
        syncDirectory(this.root);
      });
      const ref: DraftAttachment = Object.freeze({
        ...info,
        [Symbol.dispose]: () => {
          if (!this.drafts.has(ref)) return;
          this.drop(directory, [key]);
          this.drafts.delete(ref);
        },
      });
      this.drafts.set(ref, key);
      return ref;
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        ['ENOSPC', 'EDQUOT', 'EFBIG'].includes(String(error.code))
      )
        throw new DomainError('unavailable', 'The host could not store this upload', { cause: error });
      throw error;
    } finally {
      fs.rmSync(pending, { recursive: true, force: true });
    }
  }

  retain(sessionId: string, refs: readonly SessionResource[], source = sessionId) {
    const prior = this.sessions.historyPosition(source)?.resources();
    const key = 's.' + this.epoch + '.' + sessionId;
    const added: string[] = [];
    try {
      for (const ref of refs) {
        const directory = this.directory(ref.id);
        const draft = this.drafts.get(ref);
        withLease(this.lock, () => {
          const owners = this.owners(directory);
          const inherited =
            prior?.has(ref.id) && owners.some((name) => name.startsWith('s.') && name.endsWith('.' + source));
          if (!inherited && (!draft || !owners.includes(draft)))
            throw new DomainError('invalid_input', 'Missing original: ' + ref.id);
          original(directory);
          if ((source === sessionId && inherited) || owners.includes(key)) return;
          fs.writeFileSync(join(directory, key), '', privateFile);
          added.push(directory);
          syncDirectory(directory);
        });
      }
    } catch (error) {
      for (const directory of added) this.drop(directory, [key]);
      throw error;
    }
    return true as const;
  }

  private owned(sessionId: string, id: string) {
    const directory = this.directory(id);
    if (!this.owners(directory).some((name) => name.startsWith('s.') && name.endsWith('.' + sessionId)))
      return;
    return original(directory);
  }

  private lookup(sessionId: string, id: string) {
    this.sessions.assertAvailable(sessionId);
    if (this.sessions.historyPosition(sessionId)?.resources().has(id)) return this.owned(sessionId, id);
  }

  size(sessionId: string, id: string) {
    return this.lookup(sessionId, id)?.size;
  }

  paths(sessionId: string) {
    const ids = this.sessions.historyPosition(sessionId)?.resources() ?? [];
    return Array.from(ids, (id) => this.owned(sessionId, id)?.path).filter((path) => path !== undefined);
  }

  open(sessionId: string, id: string) {
    const file = this.lookup(sessionId, id);
    if (file) return { size: file.size, body: fs.createReadStream(file.path, { fd: openOriginal(file) }) };
  }

  read(sessionId: string, id: string) {
    const file = this.lookup(sessionId, id);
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
