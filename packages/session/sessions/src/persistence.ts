import type { HashedBytes } from '@mini-harness/platform/content-address';
import type { SessionEntry } from './log-api.ts';
import type { SessionRecord } from './shared/identity.ts';

export type { SessionEntry, SessionRecord };

export type SessionIdentity = Pick<SessionRecord, 'id' | 'workspaceId'>;

export const sessionCatalogVersion = 3;

export interface SessionCatalog {
  readonly version: typeof sessionCatalogVersion;
  readonly sessions: readonly SessionRecord[];
  readonly pendingCleanup?: readonly SessionIdentity[];
}

export interface SessionWriter {
  /** Persist one prepared entry before returning. A thrown append invalidates this writer. */
  append(entry: SessionEntry): void;
  close(): void;
}

type ValidateHistory = (entries: readonly SessionEntry[]) => void;

/** Snapshot creation and cleanup require a live reservation covering the conversation ID. */
export interface SessionReservation extends Disposable {
  /** Persist a reserved, unpublished history once. Never replace an existing history. */
  createHistory(session: SessionRecord, entries: readonly SessionEntry[]): void;
  checkRemoval(session: SessionIdentity): void;
  /** Remove history and attachments. Safe to repeat after partial cleanup. */
  remove(session: SessionIdentity): void;
}

/** Application-wide storage. Readers share immutable snapshots. */
export interface SessionPersistence {
  /** Short synchronous read/modify/commit section. Never await a Session while holding this lease. */
  withCatalog<T>(change: (catalog: SessionCatalog, commit: (next: SessionCatalog) => void) => T): T;
  /** Reserve the entire set without waiting, or return no lease and retain nothing. */
  reserve(ids: readonly string[]): SessionReservation | undefined;
  /** Return the same immutable snapshot until the underlying catalog changes. */
  loadCatalog(): SessionCatalog;
  historyChanged(session: SessionRecord): boolean;

  /** Index the complete prefix without creating, locking or repairing a history. */
  readHistory(session: SessionRecord): readonly SessionEntry[];
  readEntry(session: SessionRecord, seq: number): SessionEntry;
  /** Lock and verify a published generation before validating and repairing its complete prefix. */
  openWriter(session: SessionRecord, validate: ValidateHistory): SessionWriter;

  /** Store original bytes durably before publication. Existing content cannot be overwritten. */
  storeAttachments(session: SessionIdentity, files: readonly HashedBytes[]): void;
  readAttachment(session: SessionIdentity, contentId: string): Buffer | undefined;
  /** Optional native directory with original uploads named by content identity. */
  localAttachmentDirectory?(session: SessionIdentity): string | undefined;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessSessionPersistence: SessionPersistence;
  }
}
