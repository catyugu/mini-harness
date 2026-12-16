import type { RecordPresentation } from './shared/display-record.ts';

export const entryIdPattern = /^[a-f0-9]{8,64}$/i;

/** Read-only view of a committed JSON payload, including nested arrays and objects. */
export type StoredData<Data> = { readonly [Field in keyof Data]: StoredData<Data[Field]> };

/** Plugin-contributed payloads use the same durable branch record contract as native events. */
export interface PluginRecord<Data = unknown> {
  type: 'plugin-record';
  /** Stable record namespace; private plugin records use their instance address. */
  namespace: string;
  data: Data;
  /** History advances the branch; state is inherited independently; execution is never copied. */
  category?: 'state' | 'execution';
  /** Records with the same key share a latest-record index entry. */
  key?: string;
  /** Attachments referenced by this record and included in a session export. */
  attachments?: readonly string[];
}

export type LogRecord<Data = unknown> = (PluginRecord<Data> | { type: 'branch-selection' }) & {
  displays?: readonly RecordPresentation[];
  /** Durable group for displays without an owning message. */
  displayGroup?: string;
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

export interface SessionLogReader {
  readonly sessionId: string;
  readonly leafId: string | null;
  entries(after?: number): SessionEntry[];
  branch(leafId?: string | null): SessionEntry[];
  heads(): string[];
  entry(id: string): SessionEntry | undefined;
  /** Latest indexed record across the physical log. */
  latest(namespace: string, key: string): PluginEntry<unknown> | undefined;
}

/** A provider-issued reference. A bare ID can only refer to already owned content. */
export interface SessionResource {
  readonly id: string;
}

/** Resources authorize the write. Only the record and its content IDs enter history. */
export type SessionWrite = LogRecord & { readonly resources?: readonly SessionResource[] };

export interface SessionLogPort extends SessionLogReader {
  /** Returns the immutable entry after flushing it to durable storage. */
  append(event: SessionWrite, expectedLeafId?: string | null): SessionEntry;
  /** Appends a history node at the given parent and selects it in one commit. */
  appendAt(event: SessionWrite, parentId: string | null, expectedLeafId: string | null): SessionEntry;
  select(leafId: string | null, expectedLeafId: string | null): void;
}
