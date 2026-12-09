import { createHash } from 'node:crypto';
import type { SessionEntry } from './log-api.ts';
import type { SessionRecord } from './shared/identity.ts';

export type { SessionEntry, SessionRecord };

export type SessionIdentity = Pick<SessionRecord, 'id' | 'workspaceId'>;

export const sessionCatalogVersion = 2;

export interface SessionCatalog {
  readonly version: typeof sessionCatalogVersion;
  readonly sessions: readonly SessionRecord[];
  readonly pendingCleanup?: readonly SessionIdentity[];
}

export const attachmentIdPattern = /^[a-f0-9]{64}$/;
export const attachmentId = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export interface SessionAttachment {
  /** Lowercase SHA-256 digest of bytes. */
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
  /** Atomically persist the catalog and journal. A thrown commit requires Sessions to reload. */
  commitCatalog(catalog: SessionCatalog): void;

  /** Recover without creating an absent history. Validate the complete prefix before any repair. */
  recoverHistory(session: SessionRecord, validate: ValidateHistory): void;
  readHistory(session: SessionRecord): readonly SessionEntry[];
  readEntry(session: SessionRecord, seq: number): SessionEntry;
  /** Open the sole writer, validating the recovered prefix before accepting any writes. */
  openWriter(session: SessionRecord, validate: ValidateHistory): SessionWriter;

  /** Persist original bytes whose content identity Sessions has verified. */
  storeAttachments(session: SessionRecord, files: readonly SessionAttachment[]): void;
  /** Absolute directory of original uploads, named by content identity; absent before storage exists. */
  attachmentDirectory(session: SessionRecord): string | undefined;
  /** Return original bytes for a content identity. Sessions verifies the returned bytes. */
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
