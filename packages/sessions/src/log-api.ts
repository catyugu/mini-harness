import type { PluginRecord } from './records.ts';
import type { RecordPresentation } from './shared/display-record.ts';
export type SessionEvent<Data = unknown> = (PluginRecord<Data> | { type: 'branch' }) & {
  displays?: readonly RecordPresentation[];
};

export type SessionEntry<Data = unknown> = SessionEvent<Data> & {
  version: 1;
  seq: number;
  id: string;
  parentId: string | null;
  timestamp: string;
};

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
  append(event: SessionEvent, expectedLeafId?: string | null): SessionEntry;
  /** Commits a branch record and makes its branch active in one record. */
  fork(event: SessionEvent, parentId: string | null, expectedLeafId: string | null): SessionEntry;
  entry(id: string): SessionEntry | undefined;
  latest(namespace: string, key: string): PluginEntry<unknown> | undefined;
}

/** Non-mutating operations available while inspecting a closed conversation log. */
export type SessionLogReader = Pick<SessionLogPort, 'entries' | 'entry' | 'latest' | 'branch' | 'leafId'>;
