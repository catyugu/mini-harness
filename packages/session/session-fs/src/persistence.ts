import { constants, lstatSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { withLease, tryLease } from '@mini-harness/platform/lease';
import { DomainError } from '@mini-harness/platform/errors';
import { readJson, writeJson, syncDirectory, freezeJson } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform';
import type { HashedBytes } from '@mini-harness/platform/content-address';
import { exportHistory } from '@mini-harness/sessions/jsonl';
import {
  sessionCatalogVersion,
  type SessionCatalog,
  type SessionIdentity,
  type SessionPersistence,
  type SessionRecord,
  type SessionReservation,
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
    return withLease(this.catalogFile + '.lock', () => {
      let open = true;
      try {
        return change(this.loadCatalog(), (next) => {
          if (!open) throw new Error('Catalog transaction has ended');
          open = false;
          writeJson(this.catalogFile, next);
          delete this.catalog;
          syncDirectory(this.paths.home);
        });
      } finally {
        open = false;
      }
    });
  }

  private lock(id: string) {
    if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid conversation ID');
    return tryLease(join(this.paths.home, '.session-locks', id));
  }

  reserve(ids: readonly string[]): SessionReservation | undefined {
    const ordered = [...new Set(ids)].sort();
    const held = new Map<string, Disposable>();
    const release = () => {
      const leases = [...held.values()];
      held.clear();
      for (const lease of leases.reverse()) lease[Symbol.dispose]();
    };
    const requireHeld = ({ id }: SessionIdentity) => {
      if (!held.has(id)) throw new DomainError('conflict', 'Conversation is not reserved by this handle');
    };
    try {
      for (const id of ordered) {
        const lease = this.lock(id);
        if (!lease) return;
        held.set(id, lease);
      }
    } finally {
      if (held.size !== ordered.length) release();
    }
    return {
      [Symbol.dispose]: release,
      createHistory: (session, entries) => {
        requireHeld(session);
        const file = nativeFile(this.paths, session);
        writeFileSync(file, exportHistory(session, entries), { flag: 'wx', mode: 0o600, flush: true });
        syncDirectory(dirname(file));
      },
      checkRemoval: (session) => {
        requireHeld(session);
        this.localAttachmentDirectory(session);
        try {
          nativeFile(this.paths, session, false);
        } catch (error) {
          if (!missing(error)) throw error;
        }
      },
      remove: (session) => {
        requireHeld(session);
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
      },
    };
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

  private index(session: SessionRecord) {
    const index = this.histories.get(session.id);
    if (index?.createdAt === session.createdAt) return index;
  }

  historyChanged(session: SessionRecord) {
    const index = this.index(session);
    try {
      const stat = lstatSync(nativeFile(this.paths, session, false), { throwIfNoEntry: false });
      return stat?.size !== index?.length || stat?.ino !== index?.ino || stat?.dev !== index?.dev;
    } catch (error) {
      if (!missing(error)) throw error;
      return !!index;
    }
  }

  readHistory(session: SessionRecord) {
    const index = this.index(session);
    try {
      const snapshot = readHistory(nativeFile(this.paths, session, false), session, index);
      if (snapshot.index.length !== index?.length) this.histories.set(session.id, snapshot.index);
      return snapshot.entries;
    } catch (error) {
      if (!index && missing(error)) return [];
      throw error;
    }
  }

  readEntry(session: SessionRecord, seq: number) {
    const index = this.index(session);
    if (!index) throw new Error('No indexed session history');
    return readRecordAt(nativeFile(this.paths, session, false), index, seq);
  }

  openWriter(session: SessionRecord, validate: Parameters<SessionPersistence['openWriter']>[1]) {
    const previous = this.index(session);
    const lease = this.lock(session.id);
    if (!lease) throw new DomainError('conflict', 'Conversation is open for writing in another instance');
    try {
      const current = this.loadCatalog().sessions.find(({ id }) => id === session.id);
      if (current?.createdAt !== session.createdAt)
        throw new DomainError('conflict', 'Conversation changed before opening its history');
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
}
