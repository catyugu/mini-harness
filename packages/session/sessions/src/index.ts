import type { ScopeKey } from '@mini-harness/scopes';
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

export interface SessionRecords<Data = unknown> {
  list(): { id: string; timestamp: string; data: StoredData<Data> }[];
  append(data: Data, display?: RecordDisplay): Promise<string>;
}

export type PluginRecordQuery = { limit?: number; keyPrefix?: string; after?: number } | { key: string };

export interface SessionChange {
  id: string;
  commit?: SessionCommit;
}

export interface SessionCreation {
  ownerId?: string | null;
  title?: string;
  workspaceId?: string | null;
  options?: Readonly<Record<string, unknown>>;
}

export interface SessionInitialization {
  /** Repeatable initialization identity; publication with the same key returns the existing Session. */
  key?: string;
  /** Prepare initial records only for a new identity, after checking the initialization key. */
  prepare(session: SessionRecord): readonly LogRecord[];
}

export interface SessionForkOptions extends Pick<SessionCreation, 'ownerId' | 'title'> {
  initial?: SessionInitialization;
}

/** In-memory topology of the selected path. */
export interface SessionHistoryPosition {
  readonly sequence: number;
  readonly leafId: string | null;
  ancestors(): Iterable<string>;
  hasRecords(namespace: string): boolean;
}

export interface SessionIndex {
  readonly position: SessionHistoryPosition;
  entry(id: string): SessionEntry | undefined;
  records<Data>(namespace: string, query?: PluginRecordQuery): PluginEntry<Data>[];
  history(): SessionLogReader;
}

/** Read within a synchronous projection. Corrupt logs still have metadata. */
interface SessionMetadata {
  readonly record: Readonly<SessionRecord>;
  readonly scope: ScopeKey;
  readonly modifiedAt: string;
}

export interface IndexedSession extends SessionMetadata {
  readonly index: SessionIndex;
  readonly error?: never;
}

export type SessionRead = IndexedSession | (SessionMetadata & { error: string; index?: never });

/** Resources that must settle before a session log or its storage can be removed. */
export interface SessionResources {
  busy?(id: string): boolean;
  drain(ids: readonly string[]): void | Promise<void>;
}

/** The application conversation service. */
export interface Sessions {
  get(id: string): SessionRecord | undefined;
  scope(id: string): ScopeKey | undefined;
  runScope(id: string): ScopeKey | undefined;
  list(workspaceId?: string | null): SessionRecord[];
  workspacePath(id: string): string | undefined;
  workingDirectory(id: string): string;
  /** Immediate owner first, root last. */
  ancestors(id: string): SessionRecord[];
  descendants(ids: string[]): string[];
  project<T>(ids: readonly string[] | undefined, select: (read: SessionRead) => T): T[];
  /** Inspect committed records without opening a writer. An unopened log is empty; read failures throw. */
  inspectLog<T>(id: string, read: (log: SessionLogReader) => T): T;
  /** Replaced when the stored history is reopened or recovered. */
  historyPosition(id: string): SessionHistoryPosition | undefined;
  entry(id: string, entryId: string): SessionEntry | undefined;
  /** Select records by key or prefix before reading their payloads. */
  pluginRecords<Data>(id: string, namespace: string, query?: PluginRecordQuery): PluginEntry<Data>[];
  logError(id: string): string | undefined;
  diagnostics(): { id: string; message: string }[];
  /** Create a fresh session with initial state and optional caller records. */
  create(input?: SessionCreation, initial?: SessionInitialization): Promise<SessionRecord>;
  /** Inherit the source history and state, then append any supplied initial records. */
  fork(origin: SessionOrigin, input?: SessionForkOptions): Promise<SessionRecord>;
  rename(id: string, title: string, source?: SessionRecord['titleSource']): SessionRecord;
  assertAvailable(id: string): SessionRecord;
  /** Validated physical logs for the entire selection, including descendants. */
  export(ids: string[]): { record: SessionRecord; log: SessionLogReader }[];
  delete(ids: string[]): Promise<string[]>;
  /** Register deletion participation until the owner has settled its resources. */
  registerResources(resources: SessionResources): () => void;
  records<Data = unknown>(id: string, owner: RecordOwner): SessionRecords<Data>;
  /** Admit new work with assertAvailable. Active work may use its open log while draining. */
  log(id: string): SessionLogPort;
}

declare module '@mini-harness/cordis' {
  interface Events {
    /** Session metadata or committed history changed. */
    'session/changed'(change: SessionChange): void;
    'session/membership-changed'(id: string): void;
    'session/log-fault'(id: string): void;
    /** Consume owned options and contribute validated records before a fresh session is persisted. */
    'session/initialize'(
      session: Readonly<SessionRecord>,
      records: LogRecord[],
      options: Map<string, unknown>,
    ): void;
    /** Resolve the display group for a new record before it is persisted. */
    'session/display-group'(sessionId: string, record: Readonly<LogRecord>): string | undefined;
  }
  interface Context {
    harnessSessions: Sessions;
  }
}
