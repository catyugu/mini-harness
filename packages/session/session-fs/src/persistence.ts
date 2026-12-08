import { constants, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { readJson, writeJson } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import {
  sessionCatalogVersion,
  type SessionAttachment,
  type SessionCatalog,
  type SessionIdentity,
  type SessionPersistence,
  type SessionRecord,
} from '@mini-harness/sessions/persistence';
import { HistoryFile, readRecordAt, readHistory, type FileIndex } from './history.ts';
import {
  attachmentDirectory,
  deleteAttachments,
  missing,
  nativeFile,
  readAttachmentFile,
  storeAttachments,
  syncDirectory,
} from './storage.ts';

export class SessionFS implements SessionPersistence {
  private readonly histories = new Map<string, FileIndex>();
  constructor(private readonly paths: Paths) {}

  loadCatalog() {
    const { pendingCleanup = [], ...catalog } = readJson<SessionCatalog>(this.paths.registry, {
      version: sessionCatalogVersion,
      sessions: [],
      pendingCleanup: [],
    });
    return { ...catalog, pendingCleanup };
  }

  commitCatalog(catalog: SessionCatalog) {
    writeJson(this.paths.registry, catalog);
    syncDirectory(this.paths.home);
  }

  recoverHistory(session: SessionRecord, validate: Parameters<SessionPersistence['recoverHistory']>[1]) {
    const previous = this.histories.get(session.id);
    let log: HistoryFile;
    try {
      log = new HistoryFile(nativeFile(this.paths, session, false), session, 0, validate, previous);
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
      return readHistory(nativeFile(this.paths, session, false), session.id, index);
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

  openWriter(session: SessionRecord, validate: Parameters<SessionPersistence['openWriter']>[1]) {
    const previous = this.histories.get(session.id);
    const file = nativeFile(this.paths, session, !previous);
    const log = new HistoryFile(file, session, previous ? 0 : constants.O_CREAT, validate, previous);
    this.histories.set(session.id, log.index);
    return log;
  }

  storeAttachments(session: SessionRecord, files: readonly SessionAttachment[]) {
    const directory = attachmentDirectory(nativeFile(this.paths, session), true)!;
    storeAttachments(directory, files);
    syncDirectory(directory);
    syncDirectory(dirname(directory));
    syncDirectory(dirname(dirname(directory)));
  }

  readAttachment(session: SessionRecord, id: string) {
    try {
      const directory = attachmentDirectory(nativeFile(this.paths, session, false));
      return directory ? readAttachmentFile(directory, id) : undefined;
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }

  checkRemoval(session: SessionIdentity) {
    try {
      attachmentDirectory(nativeFile(this.paths, session, false));
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }

  remove(session: SessionIdentity) {
    try {
      const file = nativeFile(this.paths, session, false);
      deleteAttachments(file);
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
  }
}
