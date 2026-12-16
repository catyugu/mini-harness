import { constants, createReadStream, openSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readJson, writeJson, syncDirectory } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform';
import {
  sessionCatalogVersion,
  type AttachmentSource,
  type SessionCatalog,
  type SessionIdentity,
  type SessionPersistence,
  type SessionRecord,
} from '@mini-harness/sessions/persistence';
import { HistoryFile, readRecordAt, readHistory, type FileIndex } from './history.ts';
import { missing, nativeFile } from './storage.ts';
import { attachmentDirectory, deleteAttachments, attachmentFile, storeAttachments } from './attachments.ts';

export class SessionFS implements SessionPersistence {
  private readonly histories = new Map<string, FileIndex>();
  private readonly catalogFile: string;
  constructor(private readonly paths: Paths) {
    this.catalogFile = join(paths.home, 'sessions.json');
  }

  loadCatalog() {
    return readJson<SessionCatalog>(this.catalogFile, { version: sessionCatalogVersion, sessions: [] });
  }

  commitCatalog(catalog: SessionCatalog) {
    writeJson(this.catalogFile, catalog);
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

  storeAttachments(session: SessionIdentity, files: readonly AttachmentSource[]) {
    storeAttachments(this.paths.home, session.id, files);
  }

  localAttachmentDirectory(session: SessionIdentity) {
    return attachmentDirectory(this.paths.home, session.id);
  }

  attachmentSize(session: SessionIdentity, contentId: string) {
    return attachmentFile(this.paths.home, session.id, contentId)?.size;
  }

  openAttachment(session: SessionIdentity, contentId: string) {
    const file = attachmentFile(this.paths.home, session.id, contentId);
    if (file) {
      const fd = openSync(file.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      return { size: file.size, body: createReadStream(file.path, { fd }) };
    }
  }

  readAttachment(session: SessionIdentity, contentId: string) {
    const file = attachmentFile(this.paths.home, session.id, contentId);
    if (file) return readFileSync(file.path);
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
