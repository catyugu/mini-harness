import type { RecordPresentation } from './shared/display-record.ts';

export const entryIdPattern = /^[a-f0-9]{8,64}$/i;

/** Read-only view of a committed JSON payload, including nested arrays and objects. */
export type StoredData<Data> = { readonly [Field in keyof Data]: StoredData<Data[Field]> };

interface Presentation {
  displays?: readonly RecordPresentation[];
  /** Durable group for displays without an owning message. */
  displayGroup?: string;
}

type Hidden = { displays?: never; displayGroup?: never };

/** Only history advances the branch. State is inherited by key; execution is never copied. */
export type PluginRecord<Data = unknown> = {
  type: 'plugin-record';
  namespace: string;
  data: Data;
} & (
  | (Presentation & { category?: never; key?: string })
  | (Hidden & { category: 'state'; key: string })
  | (Hidden & { category: 'execution'; key?: string })
);

export type HistoryRecord<Data = unknown> = Extract<PluginRecord<Data>, { category?: never }>;
export type LogRecord<Data = unknown> = PluginRecord<Data> | (Hidden & { type: 'branch-selection' });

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

export interface SessionLogPort extends SessionLogReader {
  /** Returns the immutable entry after flushing it to durable storage. */
  append(event: LogRecord, expectedLeafId?: string | null): SessionEntry;
  /** Appends a history node at the given parent and selects it in one commit. */
  appendAt(event: LogRecord, parentId: string | null, expectedLeafId: string | null): SessionEntry;
  select(leafId: string | null, expectedLeafId: string | null): void;
}
