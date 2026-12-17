import { randomUUID } from 'node:crypto';
import { unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tryLease } from '@mini-harness/file-lease';
import { DomainError } from '@mini-harness/operation-error';
import { syncDirectory } from '@mini-harness/atomic-file';
import type { Paths } from '@mini-harness/environment';
import { exportHistory } from '@mini-harness/session-jsonl';
import {
  sessionIdPattern,
  validateSession,
  type SessionPersistence,
  type SessionReader,
  type SessionSnapshot,
  type SessionSnapshotInput,
  type SessionWriter,
} from '@mini-harness/session-store';
import { type SessionRecord } from '@mini-harness/session-data';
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

  list(): readonly SessionSnapshot[] {
    return [...this.directory.published.values()];
  }

  stat(id: string): SessionSnapshot | undefined {
    return this.directory.published.get(id);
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

  async create({ record, owner, entries, source }: SessionSnapshotInput) {
    validateSession(record);
    const { id, workspaceId } = record;
    using lease = this.hold([id]);
    if (!lease) throw new DomainError('conflict', 'Conversation is in use');
    const snapshot = { record, generation: randomUUID() };
    const publish = (state: State) => {
      if (source) current(state.published, source);
      if (
        record.ownerId !== (owner?.record.id ?? null) ||
        (owner && current(state.published, owner).record.workspaceId !== workspaceId)
      )
        throw new DomainError('conflict', 'Conversation owner changed before publication');
      state.unpublished.delete(id);
      state.published.set(id, snapshot);
      return snapshot;
    };
    const staged = entries.length;
    const created = await this.directory.publish((state) => {
      if (state.published.has(id)) return;
      if (state.unpublished.has(id) || nativeFile(this.paths.home, record))
        throw new DomainError('conflict', 'Conversation storage already exists');
      if (!staged) return publish(state);
      state.unpublished.set(id, { id, workspaceId });
      return snapshot;
    });
    if (!staged || !created) return created;
    const file = nativeFile(this.paths.home, record, true)!;
    writeFileSync(file, exportHistory(record, entries), { flag: 'wx', mode: 0o600, flush: true });
    syncDirectory(dirname(file));
    return await this.directory.publish(publish);
  }

  rename(session: SessionSnapshot, title: Pick<SessionRecord, 'title' | 'titleSource'>): SessionSnapshot {
    return this.directory.update((state) => {
      const before = current(state.published, session);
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
      const stored = current(state.published, session);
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
      // The ID lease already prevents deletion or replacement of this generation.
      const stored = current(this.directory.published, session);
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
    return this.directory.publish(({ unpublished }) => {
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
    const records = await this.directory.publish((state) => {
      for (const { record } of state.published.values())
        if (record.ownerId && ids.has(record.ownerId) && !ids.has(record.id))
          throw new DomainError('conflict', 'The conversation tree changed before deletion');
      return sessions.map((session) => {
        const { record } = current(state.published, session);
        nativeFile(this.paths.home, record);
        const identity = { id: record.id, workspaceId: record.workspaceId };
        state.published.delete(record.id);
        state.unpublished.set(record.id, identity);
        return identity;
      });
    });
    await forget([...ids]);
    await this.reclaim(records);
  }

  async recover(forget: Forget) {
    const ids = [...this.directory.pending.keys()];
    if (!ids.length) return;
    using lease = this.hold(ids);
    if (!lease) return;
    // Another Host may have finished cleanup before we claimed the IDs.
    const pending = this.directory.pending;
    const records = ids.flatMap((id) => pending.get(id) ?? []);
    if (!records.length) return;
    await forget(records.map(({ id }) => id));
    await this.reclaim(records);
  }
}
