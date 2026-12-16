import { lstatSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { withLease, tryLease } from '@mini-harness/platform/lease';
import { DomainError } from '@mini-harness/platform/errors';
import { syncDirectory } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform';
import { exportHistory } from '@mini-harness/sessions/jsonl';
import {
  SessionCommitError,
  sessionIdPattern,
  type SessionPersistence,
  type SessionReader,
  type SessionRecord,
  type SessionSnapshot,
  type SessionSnapshotInput,
  type SessionWriter,
} from '@mini-harness/sessions/persistence';
import { HistoryFile, HistoryReader, fileIndex, type FileIndex } from './history.ts';
import { SessionDirectory, type Identity } from './metadata.ts';
import { missing, nativeFile } from './storage.ts';
import {
  attachmentDirectory,
  deleteAttachments,
  readAttachmentFile,
  storeAttachments,
} from './attachments.ts';

type Forget = Parameters<SessionPersistence['recover']>[0];

export class SessionFS implements SessionPersistence {
  private readonly histories = new Map<string, FileIndex>();
  private readonly directory: SessionDirectory;

  constructor(private readonly paths: Paths) {
    this.directory = new SessionDirectory(paths.home);
  }

  list(): readonly SessionSnapshot[] {
    return withLease(this.directory.gate, () => this.directory.list(), 'shared');
  }

  stat(id: string): SessionSnapshot | undefined {
    return withLease(this.directory.gate, () => this.directory.get(id), 'shared');
  }

  private hold(ids: readonly string[]) {
    const leases: Disposable[] = [];
    const release = () => {
      while (leases.length) leases.pop()![Symbol.dispose]();
    };
    try {
      for (const id of [...ids].sort()) {
        if (!sessionIdPattern.test(id)) throw new Error('Invalid conversation ID');
        const lease = tryLease(join(this.directory.root, id + '.lock'));
        if (!lease) return;
        leases.push(lease);
      }
      return { [Symbol.dispose]: release };
    } finally {
      if (leases.length !== ids.length) release();
    }
  }

  private history(record: Identity) {
    try {
      const file = nativeFile(this.paths, record, false);
      if (lstatSync(file, { throwIfNoEntry: false })) return file;
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }

  create({ record, owner, entries, attachments }: SessionSnapshotInput): SessionSnapshot | undefined {
    const { id } = record;
    using lease = this.hold([id]);
    if (!lease) throw new DomainError('conflict', 'Conversation is in use');
    const data = this.directory;
    const existing = withLease(
      data.gate,
      () => {
        const pending = data.pending();
        if (pending.has(id)) throw new DomainError('conflict', 'Conversation is being removed');
        return data.get(id, pending);
      },
      'shared',
    );
    if (existing) return;
    if (this.history(record) || attachmentDirectory(this.paths.home, id))
      throw new DomainError('conflict', 'Conversation storage already exists');
    const snapshot = data.stage(record);
    try {
      if (entries.length || attachments.length) {
        const file = nativeFile(this.paths, record);
        writeFileSync(file, exportHistory(record, entries), { flag: 'wx', mode: 0o600, flush: true });
        syncDirectory(dirname(file));
        if (attachments.length) storeAttachments(this.paths.home, id, attachments);
      }
      withLease(data.gate, () => data.publish(snapshot, owner));
      return snapshot;
    } catch (cause) {
      if (cause instanceof SessionCommitError) throw cause;
      this.reclaim(record);
      data.discard(id);
      throw cause;
    }
  }

  rename(session: SessionSnapshot, title: Pick<SessionRecord, 'title' | 'titleSource'>): SessionSnapshot {
    return withLease(this.directory.gate, () => this.directory.rename(session, title));
  }

  open(session: SessionSnapshot): SessionReader {
    const { home } = this.paths;
    const data = this.directory;
    const reader = withLease(
      data.gate,
      () => {
        const current = data.require(session);
        return new HistoryReader(this.history(current.record), current, this.histories);
      },
      'shared',
    );
    const directory = () => {
      reader.assertOpen();
      return attachmentDirectory(home, data.require(session).record.id);
    };
    return {
      revision: reader.revision,
      read: () => reader.read(),
      entry: (seq) => reader.entry(seq),
      get localAttachmentDirectory() {
        return withLease(data.gate, directory, 'shared');
      },
      readAttachment(contentId) {
        const path = withLease(data.gate, directory, 'shared');
        if (!path) return;
        const bytes = readAttachmentFile(path, contentId);
        withLease(data.gate, () => data.require(session), 'shared');
        return bytes;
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
      const current = withLease(this.directory.gate, () => this.directory.require(session), 'shared');
      const { record } = current;
      const previous = fileIndex(this.histories, current);
      const file = nativeFile(this.paths, record, !previous);
      const log = new HistoryFile(file, current, validate, previous);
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
          storeAttachments(this.paths.home, record.id, files);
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

  private reclaim(record: Identity) {
    const file = this.history(record);
    if (file) {
      unlinkSync(file);
      syncDirectory(dirname(file));
    }
    this.histories.delete(record.id);
    deleteAttachments(this.paths.home, record.id);
  }

  private async cleanup(records: Identity[], forget: Forget) {
    const data = this.directory;
    await forget(records.map(({ id }) => id));
    for (const record of records) {
      this.reclaim(record);
      data.discardHeader(record.id);
    }
    // The mask must outlive every removed header, including after a crash.
    data.syncRemovals();
    withLease(data.gate, () => {
      const pending = data.pending();
      for (const { id } of records)
        if (!pending.delete(id)) throw new Error('Missing pending conversation removal');
      data.publishRemoval(pending);
    });
  }

  async remove(sessions: readonly SessionSnapshot[], forget: Forget) {
    if (!sessions.length) return;
    const chosen = new Map(sessions.map(({ record, generation }) => [record.id, generation]));
    using lease = this.hold([...chosen.keys()]);
    if (!lease) throw new DomainError('conflict', 'A conversation is open for writing in another instance');
    const data = this.directory;
    const records = withLease(data.gate, () => {
      const pending = data.pending();
      const selected: Identity[] = [];
      for (const { record, generation } of data.list(pending)) {
        if (chosen.get(record.id) === generation) {
          this.history(record);
          attachmentDirectory(this.paths.home, record.id);
          selected.push({ id: record.id, workspaceId: record.workspaceId });
        } else if (record.ownerId && chosen.has(record.ownerId)) {
          throw new DomainError('conflict', 'The conversation tree changed before deletion');
        }
      }
      if (selected.length !== sessions.length)
        throw new DomainError('conflict', 'The conversation tree changed before deletion');
      for (const item of selected) pending.set(item.id, item);
      data.publishRemoval(pending);
      return selected;
    });
    await this.cleanup(records, forget);
  }

  async recover(forget: Forget) {
    const data = this.directory;
    for (const name of readdirSync(data.staging)) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      using lease = this.hold([id]);
      if (!lease) continue;
      const staged = data.staged(id);
      if (!staged) continue;
      if (!this.stat(id)) this.reclaim(staged);
      data.discard(id);
    }
    const batch = withLease(
      data.gate,
      () => {
        const pending = data.pending();
        if (!pending.size) return;
        const lease = this.hold([...pending.keys()]);
        if (lease) return { lease, records: [...pending.values()] };
      },
      'shared',
    );
    if (!batch) return;
    using _lease = batch.lease;
    await this.cleanup(batch.records, forget);
  }
}
