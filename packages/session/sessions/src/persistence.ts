import type { Readable } from 'node:stream';
import type { ContentFile } from '@mini-harness/platform/content-address';
import type { SessionEntry } from './log-api.ts';
import type { SessionRecord } from './shared/identity.ts';

export type { SessionEntry, SessionRecord };

export type SessionIdentity = Pick<SessionRecord, 'id' | 'workspaceId'>;

export interface OpenAttachment {
  readonly size: number;
  readonly body: Readable;
}

export type AttachmentSource = ContentFile | { readonly id: string; readonly from: SessionIdentity };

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

  /** Copy verified originals before publication without loading them into memory. */
  storeAttachments(session: SessionIdentity, files: readonly AttachmentSource[]): void;
  attachmentSize(session: SessionIdentity, contentId: string): number | undefined;
  openAttachment(session: SessionIdentity, contentId: string): OpenAttachment | undefined;
  readAttachment(session: SessionIdentity, contentId: string): Buffer | undefined;
  /** Optional native directory with original uploads named by content identity. */
  localAttachmentDirectory?(session: SessionIdentity): string | undefined;
  checkRemoval(session: SessionIdentity): void;
  /** Remove history and attachments. Safe to repeat after partial cleanup. */
  remove(session: SessionIdentity): void;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessSessionPersistence: SessionPersistence;
  }
}
