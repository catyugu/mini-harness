import { constants, lstatSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { withLease, tryLease } from '@mini-harness/platform/lease';
import { DomainError } from '@mini-harness/platform/errors';
import { readJson, writeJson, syncDirectory, freezeJson } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform';
import type { HashedBytes } from '@mini-harness/platform/content-address';
import {
  sessionCatalogVersion,
  type SessionCatalog,
  type SessionIdentity,
  type SessionPersistence,
  type SessionRecord,
} from '@mini-harness/sessions/persistence';
import { HistoryFile, readRecordAt, readHistory, type FileIndex } from './history.ts';
import { missing, nativeFile } from './storage.ts';
import {
  attachmentDirectory,
  deleteAttachments,
  readAttachmentFile,
  storeAttachments,
} from './attachments.ts';

export class SessionFS implements SessionPersistence {
  private readonly histories = new Map<string, FileIndex>();
  private readonly catalogFile: string;
  constructor(private readonly paths: Paths) {
    this.catalogFile = join(paths.home, 'sessions.json');
  }

  private catalog?: { revision: string; value: SessionCatalog };

  withCatalog<T>(change: (catalog: SessionCatalog, commit: (next: SessionCatalog) => void) => T): T {
    return withLease(this.catalogFile + '.lock', () =>
      change(this.loadCatalog(), (next) => {
        writeJson(this.catalogFile, next);
        delete this.catalog;
        syncDirectory(this.paths.home);
      }),
    );
  }

  reserve(ids: readonly string[]) {
    const leases: Disposable[] = [];
    const release = () => {
      for (const lease of leases.reverse()) lease[Symbol.dispose]();
    };
    try {
      for (const id of [...ids].sort()) {
        if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid conversation ID');
        const lease = tryLease(join(this.paths.home, '.session-locks', id));
        if (!lease) return;
        leases.push(lease);
      }
      return { [Symbol.dispose]: release };
    } finally {
      if (leases.length !== ids.length) release();
    }
  }

  loadCatalog() {
    const stat = lstatSync(this.catalogFile, { bigint: true, throwIfNoEntry: false });
    const revision = stat ? [stat.ino, stat.ctimeNs, stat.size].join(':') : '';
    if (revision !== this.catalog?.revision) {
      const value = readJson<SessionCatalog>(this.catalogFile, {
        version: sessionCatalogVersion,
        sessions: [],
      });
      freezeJson(value);
      this.catalog = { revision, value };
    }
    return this.catalog.value;
  }

  historyChanged(session: SessionRecord) {
    const index = this.histories.get(session.id);
    try {
      const stat = lstatSync(nativeFile(this.paths, session, false), { throwIfNoEntry: false });
      return stat?.size !== index?.length || stat?.ino !== index?.ino || stat?.dev !== index?.dev;
    } catch (error) {
      if (!missing(error)) throw error;
      return !!index;
    }
  }

  recoverHistory(session: SessionRecord, validate: Parameters<SessionPersistence['recoverHistory']>[1]) {
    const previous = this.histories.get(session.id);
    using lease = this.reserve([session.id]);
    let log: HistoryFile;
    try {
      const file = nativeFile(this.paths, session, false);
      if (!lease) {
        // A live writer owns tail repair. Inspect a complete prefix only.
        const snapshot = readHistory(file, session.id, previous);
        validate(snapshot.entries);
        this.histories.set(session.id, snapshot.index);
        return;
      }
      log = new HistoryFile(file, session, 0, validate, previous);
    } catch (error) {
      if (previous || !missing(error)) throw error;
      validate([]);
      return;
    }
    log.close();
    this.histories.set(session.id, log.index);
  }

  readHistory(session: SessionRecord) {
    const index = this.histories.get(session.id);
    try {
      return readHistory(nativeFile(this.paths, session, false), session.id, index).entries;
    } catch (error) {
      if (!index && missing(error)) return [];
      throw error;
    }
  }

  readEntry(session: SessionRecord, seq: number) {
    const index = this.histories.get(session.id);
    if (!index) throw new Error('No indexed session history');
    return readRecordAt(nativeFile(this.paths, session, false), index, seq);
  }

  openWriter(
    session: SessionRecord,
    validate: Parameters<SessionPersistence['openWriter']>[1],
    mode: 'snapshot' | 'append',
  ) {
    const previous = this.histories.get(session.id);
    const lease = this.reserve([session.id]);
    if (!lease) throw new DomainError('conflict', 'Conversation is open for writing in another instance');
    try {
      const catalog = this.loadCatalog();
      const present =
        mode === 'snapshot'
          ? catalog.pendingCleanup?.some(({ id }) => id === session.id)
          : catalog.sessions.some(
              (record) => record.id === session.id && record.createdAt === session.createdAt,
            );
      if (!present) throw new DomainError('conflict', 'Conversation was removed before opening its history');
      const file = nativeFile(this.paths, session, !previous);
      const log = new HistoryFile(file, session, previous ? 0 : constants.O_CREAT, validate, previous);
      this.histories.set(session.id, log.index);
      return {
        append: log.append.bind(log),
        close() {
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

  storeAttachments(session: SessionIdentity, files: readonly HashedBytes[]) {
    storeAttachments(this.paths.home, session.id, files);
  }

  localAttachmentDirectory(session: SessionIdentity) {
    return attachmentDirectory(this.paths.home, session.id);
  }

  readAttachment(session: SessionIdentity, contentId: string) {
    const directory = this.localAttachmentDirectory(session);
    return directory ? readAttachmentFile(directory, contentId) : undefined;
  }

  checkRemoval(session: SessionIdentity) {
    this.localAttachmentDirectory(session);
    try {
      nativeFile(this.paths, session, false);
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }

  remove(session: SessionIdentity) {
    try {
      const file = nativeFile(this.paths, session, false);
      try {
        unlinkSync(file);
      } catch (error) {
        if (!missing(error)) throw error;
      }
      syncDirectory(dirname(file));
    } catch (error) {
      if (!missing(error)) throw error;
    }
    this.histories.delete(session.id);
    deleteAttachments(this.paths.home, session.id);
  }
}
