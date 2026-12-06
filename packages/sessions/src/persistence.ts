import type { SessionEntry } from './log-api.ts';
import type { SessionRecord } from './shared/identity.ts';

export type { SessionEntry, SessionRecord };

export type SessionIdentity = Pick<SessionRecord, 'id' | 'workspaceId'>;

export interface SessionCatalog {
  readonly sessions: readonly SessionRecord[];
  readonly pendingDelete?: readonly SessionIdentity[];
}

export interface SessionAttachment {
  id: string;
  bytes: Buffer;
}

export interface SessionWriter {
  /** Persist one prepared entry before returning. A thrown append invalidates this writer. */
  append(entry: SessionEntry): void;
  close(): void;
}

type ValidateHistory = (entries: readonly SessionEntry[]) => void;

/** Application-wide storage. Reads hand ownership of their snapshots to Sessions. */
export interface SessionPersistence {
  loadCatalog(): SessionCatalog;
  /** Atomically replace the catalog, including its deletion journal. */
  commitCatalog(catalog: SessionCatalog): void;

  /** Recover without creating an absent history. Validate the complete prefix before any repair. */
  recoverHistory(session: SessionRecord, validate: ValidateHistory): void;
  readHistory(session: SessionRecord): readonly SessionEntry[];
  readEntry(session: SessionRecord, seq: number): SessionEntry;
  /** Open the sole writer, validating the recovered prefix before accepting any writes. */
  openWriter(session: SessionRecord, validate: ValidateHistory): SessionWriter;

  storeAttachments(session: SessionRecord, files: readonly SessionAttachment[]): void;
  readAttachment(session: SessionRecord, id: string): Buffer | undefined;

  checkRemoval(session: SessionIdentity): void;
  /** Remove the history and attachments. Safe to repeat after partial cleanup. */
  remove(session: SessionIdentity): void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessSessionPersistence: SessionPersistence;
  }
}
