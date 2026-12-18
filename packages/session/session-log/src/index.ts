import type { RecordPresentation } from '@mini-harness/record-presentation';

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

/** In-memory topology of the selected path. */
export interface SessionHistoryPosition {
  /** Timestamp of the last committed entry, never earlier than creation. */
  readonly modifiedAt: string;
  readonly sequence: number;
  readonly leafId: string | null;
  /** Membership for a fixed branch, valid even after the selected leaf changes. */
  branchMembership(leafId?: string | null): (id: string | null) => boolean;
  /** Newest selected ancestor committed by this physical sequence. */
  branchAnchor(sequence: number, leafId?: string | null): string | null;
  hasRecords(namespace: string): boolean;
}

export interface SessionLogReader {
  /** The same read-only revision used by indexed queries on this log. */
  readonly position: SessionHistoryPosition;
  readonly sessionId: string;
  readonly leafId: string | null;
  entries(after?: number): SessionEntry[];
  branch(leafId?: string | null): SessionEntry[];
  heads(): string[];
  entry(id: string): SessionEntry | undefined;
  /** Latest indexed record across the physical log. */
  latest(namespace: string, key: string): PluginEntry<unknown> | undefined;
}

export interface SessionLogPort extends SessionLogReader {
  /** Returns the immutable entry after flushing it to durable storage. */
  append(event: LogRecord, expectedLeafId?: string | null): SessionEntry;
  /** Appends a history node at the given parent and selects it in one commit. */
  appendAt(event: LogRecord, parentId: string | null, expectedLeafId: string | null): SessionEntry;
  select(leafId: string | null, expectedLeafId: string | null): void;
}

export { branchEntry, defineProjection, type ProjectionDefinition } from './projection.ts';
