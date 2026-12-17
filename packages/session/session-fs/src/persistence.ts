import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tryLease } from '@mini-harness/platform/lease';
import { DomainError } from '@mini-harness/platform/errors';
import { requirePrivateDirectory } from '@mini-harness/platform/local-secret';
import { syncDirectory } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform';
import { SessionHistory } from '@mini-harness/sessions/history';
import type { OfflineSessionHistory } from '@mini-harness/sessions/authority';
import { exportHistory } from '@mini-harness/sessions/jsonl';
import {
  sessionIdPattern,
  validateSession,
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

type Forget = Parameters<SessionPersistence['recover']>[0];

export class SessionFS implements SessionPersistence {
  private readonly histories = new Map<string, FileIndex>();
  private readonly directory: SessionDirectory;
  constructor(private readonly paths: Paths) {
    this.directory = new SessionDirectory(paths.home);
  }

  get offline(): OfflineSessionHistory | undefined {
    const id = this.directory.establishAuthority();
    if (id) return this.authority(id);
  }

  scanOffline(): OfflineSessionHistory {
    const id = this.directory.read(({ authority }) => authority);
    if (!id) throw new Error('Native history authority is missing');
    return this.authority(id);
  }

  private authority(id: string): OfflineSessionHistory {
    return {
      id: 'session-fs:' + id,
      inspect: (inspect) =>
        this.directory.inspectOffline(id, (state) => inspect(this.completeEntries(state))),
    };
  }

  private *completeEntries(state: State) {
    if (state.unpublished.size) throw new Error('Session recovery is pending');
    const root = join(this.paths.home, 'sessions');
    const logs = new Map<string, SessionSnapshot>();
    for (const session of state.published.values()) {
      const path = nativeFile(this.paths.home, session.record);
      if (!path) throw new Error('Missing conversation history: ' + session.record.id);
      logs.set(path, session);
    }
    if (existsSync(root)) {
      requirePrivateDirectory(root);
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith('.lock') && sessionIdPattern.test(entry.name.slice(0, -5)))
          continue;
        if (!entry.isDirectory() || !/^(unbound|[a-f0-9]{16})$/.test(entry.name))
          throw new Error('Unknown session storage: ' + entry.name);
        const directory = join(root, entry.name);
        requirePrivateDirectory(directory);
        for (const name of readdirSync(directory))
          if (!logs.has(join(directory, name))) throw new Error('Unexpected session history: ' + name);
      }
    }
    for (const [path, session] of logs) {
      using lease = this.hold([session.record.id]);
      if (!lease) throw new DomainError('conflict', 'Conversation writer is active');
      using reader = new HistoryReader(path, session, this.histories);
      const entries = reader.read('complete');
      new SessionHistory(session.record.id).loadEntries(entries);
      yield* entries;
    }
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

  create({ record, owner, entries, source }: SessionSnapshotInput): SessionSnapshot | undefined {
    validateSession(record);
    const { id, workspaceId } = record;
    using lease = this.hold([id]);
    if (!lease) throw new DomainError('conflict', 'Conversation is in use');
    const snapshot = { record, generation: randomUUID() };
    const publish = (state: State) => {
      if (source) current(state, source);
      if (
        record.ownerId !== (owner?.record.id ?? null) ||
        (owner && current(state, owner).record.workspaceId !== workspaceId)
      )
        throw new DomainError('conflict', 'Conversation owner changed before publication');
      state.unpublished.delete(id);
      state.published.set(id, snapshot);
      return snapshot;
    };
    const created = this.directory.update((state) => {
      if (state.published.has(id)) return;
      if (state.unpublished.has(id) || nativeFile(this.paths.home, record))
        throw new DomainError('conflict', 'Conversation storage already exists');
      if (!entries.length && !state.authority) return { snapshot: publish(state) };
      state.unpublished.set(id, { id, workspaceId });
      return { snapshot, staged: true };
    });
    if (!created?.staged) return created?.snapshot;
    const file = nativeFile(this.paths.home, record, true)!;
    writeFileSync(file, exportHistory(record, entries), { flag: 'wx', mode: 0o600, flush: true });
    syncDirectory(dirname(file));
    return this.directory.update(publish);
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

  open(session: SessionSnapshot): SessionReader {
    return this.directory.read((state) => {
      const stored = current(state, session);
      return new HistoryReader(nativeFile(this.paths.home, stored.record), stored, this.histories);
    });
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
      return {
        append(entry) {
          if (closed) throw new Error('Session writer is closed');
          log.append(entry);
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
