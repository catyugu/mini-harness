import type { RecordPresentation } from './shared/display-record.ts';

/** Read-only view of a committed JSON payload, including nested arrays and objects. */
export type StoredData<Data> = { readonly [Field in keyof Data]: StoredData<Data[Field]> };

/** Plugin-contributed payloads use the same durable branch record contract as native events. */
export interface PluginRecord<Data = unknown> {
  type: 'plugin-record';
  /** Stable record namespace; private plugin records use their instance address. */
  namespace: string;
  data: Data;
  /** Session-scoped records do not advance the selected branch. */
  scope?: 'session';
  /** Records with the same key share a latest-record index entry. */
  key?: string;
  /** Attachments referenced by this record and included in a session export. */
  attachments?: readonly string[];
}

export type LogRecord<Data = unknown> = (PluginRecord<Data> | { type: 'branch' }) & {
  displays?: readonly RecordPresentation[];
};

export type SessionEntry<Data = unknown> = StoredData<
  LogRecord<Data> & {
    seq: number;
    id: string;
    parentId: string | null;
    timestamp: string;
  }
>;

export interface SessionCommit {
  entry: SessionEntry;
  previousLeafId: string | null;
  leafId: string | null;
}

export type PluginEntry<Data> = Extract<SessionEntry<Data>, { type: 'plugin-record' }>;

export function recordIn<Data>(
  entry: SessionEntry | undefined,
  namespace: string,
): PluginEntry<Data> | undefined {
  if (entry?.type === 'plugin-record' && entry.namespace === namespace) return entry as PluginEntry<Data>;
}

export interface SessionLogPort {
  readonly sessionId: string;
  readonly leafId: string | null;
  entries(after?: number): SessionEntry[];
  branch(leafId?: string | null): SessionEntry[];
  /** Returns the immutable committed entry after flushing it to durable storage. */
  append(event: LogRecord, expectedLeafId?: string | null): SessionEntry;
  /** Commits a branch record and makes its branch active in one record. */
  fork(event: LogRecord, parentId: string | null, expectedLeafId: string | null): SessionEntry;
  entry(id: string): SessionEntry | undefined;
  latest(namespace: string, key: string): PluginEntry<unknown> | undefined;
}

/** Non-mutating operations available while inspecting a closed conversation log. */
export type SessionLogReader = Pick<SessionLogPort, 'entries' | 'entry' | 'latest' | 'branch' | 'leafId'>;

/** Unique original uploads referenced by committed records, across all branches. */
export function referencedAttachments(entries: readonly SessionEntry[]) {
  const ids = new Set<string>();
  for (const entry of entries) {
    if (entry.type === 'plugin-record')
      for (const id of entry.attachments ?? []) ids.add(id);
  }
  return ids;
}
