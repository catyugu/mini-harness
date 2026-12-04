import type { PluginRecord } from './records.ts';
import type { RecordPresentation } from './shared/display-record.ts';
import type { ThinkingLevel, ModelChoice } from '@mini-harness/llm/vocabulary';
import type { MessageOrigin, PreparedMessage } from '@mini-harness/input/message';
import type { NativeMessage } from '@mini-harness/llm/api';

/** The durable session protocol is independent of any model SDK. */
type SessionOperation<Data = unknown> =
  | {
      type: 'message';
      message: NativeMessage;
      presentation?: PreparedMessage;
      submissionId?: string;
      inboxId?: string;
      origin?: MessageOrigin;
      selection?: { model: ModelChoice; thinkingLevel?: ThinkingLevel };
    }
  | PluginRecord<Data>
  | { type: 'branch' };

export type SessionEvent<Data = unknown> = SessionOperation<Data> & {
  displays?: readonly RecordPresentation[];
};

export type SessionEntry<Data = unknown> = SessionEvent<Data> & {
  version: 1;
  seq: number;
  id: string;
  parentId: string | null;
  timestamp: string;
};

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
  /** Returns only after the complete record has been flushed to durable storage. */
  append(event: SessionEvent, expectedLeafId?: string | null): SessionEntry;
  /** Commits a replacement message and makes its branch active in one record. */
  revise(
    event: Extract<SessionEvent, { type: 'message' }>,
    parentId: string | null,
    expectedLeafId: string | null,
  ): SessionEntry;
  entry(id: string): SessionEntry | undefined;
  latest(namespace: string, key: string): PluginEntry<unknown> | undefined;
}

/** Non-mutating operations available while inspecting a closed conversation log. */
export type SessionLogReader = Pick<SessionLogPort, 'entries' | 'entry' | 'latest' | 'branch' | 'leafId'>;
