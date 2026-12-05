import type { ScopeKey } from '@mini-harness/plugin-api/scopes';
import type { SessionRecord } from './shared/identity.ts';
import type {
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

/** The native persistence provider owns the conversation catalog, history and writers. */
export interface SessionStore {
  /** `change` events carry SessionChange. Log commits are included only after a successful write. */
  readonly events: EventTarget;
  get(id: string): SessionRecord | undefined;
  scope(id: string): ScopeKey | undefined;
  runScope(id: string): ScopeKey | undefined;
  list(workspaceId?: string | null): SessionRecord[];
  workspacePath(id: string): string | undefined;
  depth(id: string): number;
  descendants(ids: string[]): string[];
  modifiedAt(record: SessionRecord): string;
  /** Whether any live operation is waiting for user interaction. */
  waitingForUser(id: string): boolean;
  /** Inspect committed records without opening a writer. An unopened log is empty; read failures throw. */
  inspectLog<T>(id: string, read: (log: SessionLogReader) => T): T;
  entry(id: string, entryId: string): SessionEntry | undefined;
  /** Select records by key or prefix before reading their payloads. */
  pluginRecords<Data>(id: string, namespace: string, query?: PluginRecordQuery): PluginEntry<Data>[];
  logError(id: string): string | undefined;
  diagnostics(): { id: string; message: string }[];
  create(input?: { parentId?: string | null; title?: string; workspaceId?: string | null }): SessionRecord;
  rename(id: string, title: string, source?: SessionRecord['titleSource']): SessionRecord;
  assertAvailable(id: string): SessionRecord;
  /** Mark a conversation as waiting until the returned release is called or the signal aborts. */
  waitForUser(id: string, signal: AbortSignal): () => void;
  beforeDelete(handler: { quiesce(ids: string[]): Promise<void>; busy?(id: string): boolean }): () => void;
  export(ids: string[]): (SessionRecord & { log: string; attachments: Record<string, string> })[];
  delete(ids: string[]): Promise<string[]>;
  records<Data = unknown>(id: string, owner: RecordOwner): SessionRecords<Data>;
  log(id: string): SessionLogPort;
  storeAttachments(id: string, files: readonly { id: string; bytes: Buffer }[]): void;
  readAttachment(id: string, attachmentId: string): Buffer | undefined;
  attachmentDirectory(id: string): string | undefined;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessSessions: SessionStore;
  }
}
