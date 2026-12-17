import { DomainError } from '@mini-harness/operation-error';
import { entryIdPattern, type SessionEntry } from '@mini-harness/session-log';
import type { SessionRecord } from '@mini-harness/session-data';

/** Generation changes on recreation, never on rename or append. Treat it as opaque. */
export interface SessionSnapshot {
  readonly record: SessionRecord;
  readonly generation: string;
}

export interface SessionSnapshotInput {
  readonly record: SessionRecord;
  readonly owner: SessionSnapshot | undefined;
  readonly entries: readonly SessionEntry[];
  readonly source?: SessionSnapshot;
}

/** Equal revisions of the same generation permit reuse of the history projection. */
export interface SessionReader extends Disposable {
  readonly revision: string;
  read(): readonly SessionEntry[];
  entry(seq: number): SessionEntry;
}

/** Exclusive until disposed. Append must be durable before returning. */
export interface SessionWriter extends Disposable {
  append(entry: SessionEntry): void;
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
  create(input: SessionSnapshotInput): Promise<SessionSnapshot | undefined>;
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

export const sessionIdPattern = /^[a-f0-9-]{36}$/i;

export function validateSession(record: SessionRecord) {
  if (
    !record ||
    typeof record.id !== 'string' ||
    !sessionIdPattern.test(record.id) ||
    (record.workspaceId !== null && typeof record.workspaceId !== 'string') ||
    (record.ownerId !== null &&
      (typeof record.ownerId !== 'string' || !sessionIdPattern.test(record.ownerId))) ||
    typeof record.title !== 'string' ||
    !['auto', 'manual'].includes(record.titleSource) ||
    typeof record.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(record.createdAt))
  )
    throw new Error('Invalid conversation metadata');
  const { origin } = record;
  if (
    origin !== null &&
    (!origin ||
      typeof origin.sessionId !== 'string' ||
      !sessionIdPattern.test(origin.sessionId) ||
      origin.sessionId === record.id ||
      (origin.entryId !== null &&
        (typeof origin.entryId !== 'string' || !entryIdPattern.test(origin.entryId))))
  )
    throw new Error('Invalid conversation origin');
}

export function validateOwnership(sessions: readonly SessionRecord[]) {
  const records = new Map<string, SessionRecord>();
  for (const record of sessions) {
    validateSession(record);
    records.set(record.id, record);
  }
  if (records.size !== sessions.length) throw new Error('Duplicate conversation identity');
  for (const record of sessions) {
    const ancestors = new Set([record.id]);
    for (let item = record; item.ownerId; ) {
      const parent = records.get(item.ownerId);
      if (!parent || parent.workspaceId !== record.workspaceId || ancestors.has(parent.id))
        throw new Error('Invalid conversation ancestry');
      ancestors.add(parent.id);
      item = parent;
    }
  }
  return records;
}
