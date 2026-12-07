import type { ScopeKey } from '@mini-harness/plugin-api/scopes';
import type { SessionAttachment } from './persistence.ts';
import type { SessionOrigin, SessionRecord } from './shared/identity.ts';
import type {
  LogRecord,
  PluginEntry,
  SessionCommit,
  SessionEntry,
  SessionLogPort,
  SessionLogReader,
  StoredData,
} from './log-api.ts';
export type { SessionLogPort, SessionEntry, LogRecord, SessionCommit, PluginRecord } from './log-api.ts';

import type { RecordDisplay, RecordOwner } from './shared/display-record.ts';
export type { RecordDisplay, RecordOwner } from './shared/display-record.ts';

export interface SessionRecords<Data = unknown> {
  list(): { id: string; timestamp: string; data: StoredData<Data> }[];
  append(data: Data, display?: RecordDisplay): Promise<string>;
}

export type PluginRecordQuery = { limit?: number; keyPrefix?: string } | { key: string };

export interface SessionChange {
  id: string;
  deleted: boolean;
  commit?: SessionCommit;
}

interface SessionCreation {
  ownerId?: string | null;
  title?: string;
  workspaceId?: string | null;
}

export interface SessionSnapshot {
  /** Projected source branch entries. Empty when creating without an origin. */
  entries: readonly SessionEntry[];
  /** Session-scoped plugin records to append after the projected branch, in order. */
  initialization?: readonly LogRecord[];
  /** Original uploads supplied with the initialization records. */
  attachments?: readonly SessionAttachment[];
}

export type EmptySessionInitialization = [
  input: SessionCreation,
  origin: null,
  project: (destination: Readonly<SessionRecord>) => SessionSnapshot,
];

export type ForkSessionInitialization = [
  input: Pick<SessionCreation, 'ownerId' | 'title'>,
  origin: SessionOrigin,
  project: (
    log: SessionLogReader,
    branch: readonly SessionEntry[],
    destination: Readonly<SessionRecord>,
  ) => SessionSnapshot,
];

/** In-memory topology of the selected path. */
export interface SessionHistoryPosition {
  readonly leafId: string | null;
  ancestors(): Iterable<string>;
  hasRecords(namespace: string): boolean;
}

/** The application conversation service. */
export interface Sessions {
  /**
   * `change` carries SessionChange and includes log commits after a successful write.
   * `log-fault` carries the session ID after a log failure is recorded.
   */
  readonly events: EventTarget;
  get(id: string): SessionRecord | undefined;
  scope(id: string): ScopeKey | undefined;
  runScope(id: string): ScopeKey | undefined;
  list(workspaceId?: string | null): SessionRecord[];
  workspacePath(id: string): string | undefined;
  /** Immediate owner first, root last. */
  ancestors(id: string): SessionRecord[];
  descendants(ids: string[]): string[];
  modifiedAt(record: SessionRecord): string;
  /** Inspect committed records without opening a writer. An unopened log is empty; read failures throw. */
  inspectLog<T>(id: string, read: (log: SessionLogReader) => T): T;
  /** Replaced when the stored history is reopened or recovered. */
  historyPosition(id: string): SessionHistoryPosition | undefined;
  entry(id: string, entryId: string): SessionEntry | undefined;
  /** Select records by key or prefix before reading their payloads. */
  pluginRecords<Data>(id: string, namespace: string, query?: PluginRecordQuery): PluginEntry<Data>[];
  logError(id: string): string | undefined;
  diagnostics(): { id: string; message: string }[];
  create(input?: SessionCreation): SessionRecord;
  /** Prepare the initial history and uploads before publishing a fresh or forked session. */
  createInitialized(...initialization: EmptySessionInitialization): Promise<SessionRecord>;
  createInitialized(...initialization: ForkSessionInitialization): Promise<SessionRecord>;
  rename(id: string, title: string, source?: SessionRecord['titleSource']): SessionRecord;
  assertAvailable(id: string): SessionRecord;
  beforeDelete(handler: { quiesce(ids: string[]): Promise<void>; busy?(id: string): boolean }): () => void;
  export(ids: string[]): (SessionRecord & { log: string; attachments: Record<string, string> })[];
  delete(ids: string[]): Promise<string[]>;
  records<Data = unknown>(id: string, owner: RecordOwner): SessionRecords<Data>;
  /** Admit new work with assertAvailable. Active work may use its open log while draining. */
  log(id: string): SessionLogPort;
  storeAttachments(id: string, files: readonly SessionAttachment[]): void;
  /** Reads original bytes referenced by a committed record in this conversation. */
  readAttachment(id: string, attachmentId: string): Buffer | undefined;
}

declare module 'mini-harness/cordis' {
  interface Events {
    /** Resolve the display group for a new record before it is persisted. */
    'session/display-group'(sessionId: string, record: Readonly<LogRecord>): string | undefined;
  }
  interface Context {
    harnessSessions: Sessions;
  }
}
