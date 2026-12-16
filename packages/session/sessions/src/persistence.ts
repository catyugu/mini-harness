import type { Readable } from 'node:stream';
import type { ContentFile } from '@mini-harness/platform/content-address';
import { DomainError } from '@mini-harness/platform/errors';
import type { SessionEntry } from './log-api.ts';
import type { SessionRecord } from './shared/identity.ts';

export type { SessionEntry, SessionRecord };
export { sessionIdPattern, validateSession, validateOwnership } from './identity.ts';

/** Generation changes on recreation, never on rename or append. Treat it as opaque. */
export interface SessionSnapshot {
  readonly record: SessionRecord;
  readonly generation: string;
}

export interface OpenAttachment {
  readonly size: number;
  readonly body: Readable;
}

/** An immutable staged file or an original owned by the specified source generation. */
export type AttachmentSource = ContentFile | { readonly id: string; readonly from: SessionSnapshot };

export interface SessionSnapshotInput {
  readonly record: SessionRecord;
  readonly owner: SessionSnapshot | undefined;
  readonly entries: readonly SessionEntry[];
  readonly attachments: readonly AttachmentSource[];
}

/** Equal revisions of the same generation permit reuse of the history projection. */
export interface SessionReader extends Disposable {
  readonly revision: string;
  read(): readonly SessionEntry[];
  entry(seq: number): SessionEntry;
  attachmentSize(contentId: string): number | undefined;
  /** The returned stream owns its handle and can outlive this reader. */
  openAttachment(contentId: string): OpenAttachment | undefined;
  readAttachment(contentId: string): Buffer | undefined;
  readonly localAttachmentDirectory?: string | undefined;
}

/** Exclusive until disposed. Append must be durable before returning. */
export interface SessionWriter extends Disposable {
  append(entry: SessionEntry): void;
  storeAttachments(files: readonly ContentFile[]): void;
}

/** A commit may have reached storage. Do not publish or issue new work before reopening. */
export class SessionCommitError extends DomainError {
  constructor(cause: unknown) {
    super('unavailable', 'Conversation metadata commit is uncertain. Restart the Profile to reload it.', {
      cause,
    });
  }
}

type ForgetScopes = (ids: readonly string[]) => Promise<void>;

/** Application-wide persistence. Every operation on a snapshot checks its generation. */
export interface SessionPersistence {
  list(): readonly SessionSnapshot[];
  stat(id: string): SessionSnapshot | undefined;
  /** Publish the complete snapshot if absent, checking parent generation and workspace at commit. */
  create(input: SessionSnapshotInput): SessionSnapshot | undefined;
  /** An automatic title must not supersede a manual one, including a concurrent edit. */
  rename(session: SessionSnapshot, title: Pick<SessionRecord, 'title' | 'titleSource'>): SessionSnapshot;
  open(session: SessionSnapshot): SessionReader;
  /** Validate the complete prefix synchronously before any writable repair. */
  openWriter(session: SessionSnapshot, validate: (entries: readonly SessionEntry[]) => void): SessionWriter;
  /** Recheck the closed set and atomically hide it. Retain ownership through forget and reclamation. */
  remove(sessions: readonly SessionSnapshot[], forget: ForgetScopes): Promise<void>;
  /** Resume interrupted reclamation. Never forget resources still owned by another writer. */
  recover(forget: ForgetScopes): Promise<void>;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessSessionPersistence: SessionPersistence;
  }
}
