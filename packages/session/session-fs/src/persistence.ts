import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  createReadStream,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { tryLease } from '@mini-harness/platform/lease';
import { DomainError } from '@mini-harness/platform/errors';
import { syncDirectory } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform';
import { exportHistory } from '@mini-harness/sessions/jsonl';
import {
  SessionCommitError,
  sessionIdPattern,
  validateSession,
  type AttachmentSource,
  type SessionPersistence,
  type SessionReader,
  type SessionRecord,
  type SessionSnapshot,
  type SessionSnapshotInput,
  type SessionWriter,
} from '@mini-harness/sessions/persistence';
import { HistoryFile, HistoryReader, fileIndex, type FileIndex } from './history.ts';
import { SessionDirectory, current, type Identity, type State } from './catalog.ts';
import { nativeFile } from './storage.ts';
import { attachmentDirectory, deleteAttachments, attachmentFile, storeAttachments } from './attachments.ts';

type Forget = Parameters<SessionPersistence['recover']>[0];

export class SessionFS implements SessionPersistence {
  private readonly histories = new Map<string, FileIndex>();
  private readonly directory: SessionDirectory;

  constructor(private readonly paths: Paths) {
    this.directory = new SessionDirectory(paths.home);
  }

  list(): readonly SessionSnapshot[] {
    return this.directory.read(({ published }) => [...published.values()]);
  }

  stat(id: string): SessionSnapshot | undefined {
    return this.directory.read(({ published }) => published.get(id));
  }

  private hold(ids: readonly string[]) {
    const leases: Disposable[] = [];
    const release = () => {
      while (leases.length) leases.pop()![Symbol.dispose]();
    };
    try {
      for (const id of [...ids].sort()) {
        if (!sessionIdPattern.test(id)) throw new Error('Invalid conversation ID');
        const lease = tryLease(join(this.paths.home, 'sessions', id + '.lock'));
        if (!lease) return;
        leases.push(lease);
      }
      return { [Symbol.dispose]: release };
    } finally {
      if (leases.length !== ids.length) release();
    }
  }

  create({ record, owner, entries, attachments }: SessionSnapshotInput): SessionSnapshot | undefined {
    validateSession(record);
    const { id, workspaceId } = record;
    using lease = this.hold([id]);
    if (!lease) throw new DomainError('conflict', 'Conversation is in use');
    const snapshot = { record, generation: randomUUID() };
    const publish = (state: State) => {
      if (
        record.ownerId !== (owner?.record.id ?? null) ||
        (owner && current(state, owner).record.workspaceId !== workspaceId)
      )
        throw new DomainError('conflict', 'Conversation owner changed before publication');
      state.unpublished.delete(id);
      state.published.set(id, snapshot);
      return snapshot;
    };
    const staged = entries.length || attachments.length;
    const created = this.directory.update((state) => {
      if (state.published.has(id)) return;
      if (
        state.unpublished.has(id) ||
        nativeFile(this.paths.home, record) ||
        attachmentDirectory(this.paths.home, id)
      )
        throw new DomainError('conflict', 'Conversation storage already exists');
      if (!staged) return publish(state);
      state.unpublished.set(id, { id, workspaceId });
      return snapshot;
    });
    if (!staged || !created) return created;
    try {
      const file = nativeFile(this.paths.home, record, true)!;
      writeFileSync(file, exportHistory(record, entries), { flag: 'wx', mode: 0o600, flush: true });
      syncDirectory(dirname(file));
      if (attachments.length) this.store(id, attachments);
      return this.directory.update(publish);
    } catch (cause) {
      if (!(cause instanceof SessionCommitError)) this.reclaim([record]);
      throw cause;
    }
  }

  rename(session: SessionSnapshot, title: Pick<SessionRecord, 'title' | 'titleSource'>): SessionSnapshot {
    return this.directory.update((state) => {
      const before = current(state, session);
      if (title.titleSource === 'auto' && before.record.titleSource === 'manual') return before;
      const next = {
        ...before,
        record: { ...before.record, title: title.title, titleSource: title.titleSource },
      };
      state.published.set(next.record.id, next);
      return next;
    });
  }

  private store(id: string, files: readonly AttachmentSource[]) {
    storeAttachments(this.paths.home, id, files, (source) => {
      this.directory.read((state) => current(state, source));
    });
  }

  open(session: SessionSnapshot): SessionReader {
    const { home } = this.paths;
    const data = this.directory;
    const reader = data.read((state) => {
      const stored = current(state, session);
      return new HistoryReader(nativeFile(home, stored.record), stored, this.histories);
    });
    const access = <T>(read: (record: SessionRecord) => T) =>
      data.read((state) => {
        reader.assertOpen();
        return read(current(state, session).record);
      });
    const attachment = <T>(id: string, read: (file: { path: string; size: number }) => T) =>
      access((record) => {
        const file = attachmentFile(home, record.id, id);
        if (file) return read(file);
      });
    const openFile = (id: string) =>
      attachment(id, ({ path, size }) => ({
        path,
        size,
        fd: openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)),
      }));
    return {
      revision: reader.revision,
      read: () => reader.read(),
      entry: (seq) => reader.entry(seq),
      get localAttachmentDirectory() {
        return access(({ id }) => attachmentDirectory(home, id));
      },
      attachmentSize: (id) => attachment(id, ({ size }) => size),
      openAttachment(id) {
        const file = openFile(id);
        if (file) return { size: file.size, body: createReadStream(file.path, { fd: file.fd }) };
      },
      readAttachment(id) {
        const file = openFile(id);
        if (!file) return;
        try {
          return readFileSync(file.fd);
        } finally {
          closeSync(file.fd);
        }
      },
      [Symbol.dispose]: () => reader[Symbol.dispose](),
    };
  }

  openWriter(
    session: SessionSnapshot,
    validate: Parameters<SessionPersistence['openWriter']>[1],
  ): SessionWriter {
    const lease = this.hold([session.record.id]);
    if (!lease) throw new DomainError('conflict', 'Conversation is open for writing in another instance');
    try {
      const stored = this.directory.read((state) => current(state, session));
      const { record } = stored;
      const previous = fileIndex(this.histories, stored);
      const file = nativeFile(this.paths.home, record, !previous);
      if (!file) throw new Error('Acknowledged session history is missing');
      const log = new HistoryFile(file, stored, validate, previous);
      this.histories.set(record.id, log.index);
      let closed = false;
      const check = () => {
        if (closed) throw new Error('Session writer is closed');
      };
      return {
        append(entry) {
          check();
          log.append(entry);
        },
        storeAttachments: (files) => {
          check();
          this.store(record.id, files);
        },
        [Symbol.dispose]() {
          if (closed) return;
          closed = true;
          try {
            log.close();
          } finally {
            lease[Symbol.dispose]();
          }
        },
      };
    } catch (error) {
      lease[Symbol.dispose]();
      throw error;
    }
  }

  /** The ID leases outlive asynchronous scope cleanup and publication of the final state. */
  private reclaim(records: Identity[]) {
    for (const record of records) {
      const file = nativeFile(this.paths.home, record);
      if (file) {
        unlinkSync(file);
        syncDirectory(dirname(file));
      }
      this.histories.delete(record.id);
      deleteAttachments(this.paths.home, record.id);
    }
    this.directory.update(({ unpublished }) => {
      for (const { id } of records)
        if (!unpublished.delete(id)) throw new Error('Missing unpublished conversation');
      return true;
    });
  }

  async remove(sessions: readonly SessionSnapshot[], forget: Forget) {
    if (!sessions.length) return;
    const ids = new Set(sessions.map(({ record }) => record.id));
    using lease = this.hold([...ids]);
    if (!lease) throw new DomainError('conflict', 'A conversation is open for writing in another instance');
    const records = this.directory.update((state) => {
      for (const { record } of state.published.values())
        if (record.ownerId && ids.has(record.ownerId) && !ids.has(record.id))
          throw new DomainError('conflict', 'The conversation tree changed before deletion');
      return sessions.map((session) => {
        const { record } = current(state, session);
        nativeFile(this.paths.home, record);
        attachmentDirectory(this.paths.home, record.id);
        const identity = { id: record.id, workspaceId: record.workspaceId };
        state.published.delete(record.id);
        state.unpublished.set(record.id, identity);
        return identity;
      });
    });
    await forget([...ids]);
    this.reclaim(records);
  }

  async recover(forget: Forget) {
    const batch = this.directory.read(({ unpublished }) => {
      if (!unpublished.size) return;
      const ids = [...unpublished.keys()];
      const lease = this.hold(ids);
      if (lease) return { lease, ids, records: [...unpublished.values()] };
    });
    if (!batch) return;
    using _lease = batch.lease;
    await forget(batch.ids);
    this.reclaim(batch.records);
  }
}
