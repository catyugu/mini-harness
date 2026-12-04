import type { PluginRecord } from './records.ts';
import type { RecordOwner, RecordPresentation } from './shared/display-record.ts';
import type { LogEntry } from './record-log.ts';
import type { ContentDelta } from './content-delta.ts';
import type { ThinkingLevel, ModelChoice } from '@mini-harness/llm/vocabulary';
import type { MessageOrigin, PreparedMessage } from '@mini-harness/input/message';
import type { InputMeasurement, NativeMessage, NativeToolMessage } from '@mini-harness/llm/api';

/** Changes relative to the parent branch's model context, not a copied transcript. */
export interface MessagePatch {
  start: number;
  deleteCount: number;
  insert: NativeMessage[];
}

/** Replace intervals of the parent branch's effective context atomically. */
export interface ContextReplacement extends MessagePatch {
  /** Keep the original content reference for one-for-one edits. */
  preserveSource?: true;
}

/** The durable session protocol is independent of any model SDK. */
type SessionOperation<Data = unknown> =
  | {
      type: 'message';
      message: NativeMessage;
      presentation?: PreparedMessage;
      elapsedMs?: number;
      submissionId?: string;
      inboxId?: string;
      origin?: MessageOrigin;
      selection?: { model: ModelChoice; thinkingLevel?: ThinkingLevel };
    }
  | { type: 'tool-execution'; result: NativeToolMessage }
  /** A committed model-visible projection of the recorded raw execution. */
  | { type: 'tool-accepted'; executionId: string; contentDelta?: ContentDelta }
  | PluginRecord<Data>
  | {
      type: 'context-replace';
      replacements: ContextReplacement[];
      measurement?: InputMeasurement & { model: ModelChoice };
    }
  | { type: 'branch' };

export type SessionEvent<Data = unknown> = SessionOperation<Data> & {
  displays?: readonly RecordPresentation[];
};

export type SessionEntry<Data = unknown> = LogEntry<SessionEvent<Data>>;

export type PluginEntry<Data> = Extract<SessionEntry<Data>, { type: 'plugin-record' }>;

export interface SessionContext {
  leafId: string | null;
  /** Effective messages on the selected branch after applying replacements. */
  contextMessages: NativeMessage[];
  /** Original entry IDs parallel to contextMessages. Synthetic entries use their replacement record ID. */
  contextEntryIds: string[];
  model?: ModelChoice;
  thinkingLevel?: ThinkingLevel;
}

export interface SessionLogPort {
  readonly sessionId: string;
  readonly leafId: string | null;
  entries(after?: number): SessionEntry[];
  /** Fetch the pre-pruning message or, for tool results, the raw execution before transforms. */
  originalMessage(id: string, raw?: boolean): NativeMessage | undefined;
  branch(leafId?: string | null): SessionEntry[];
  /** Returns only after the complete record has been flushed to durable storage. */
  append(event: SessionEvent, expectedLeafId?: string | null): SessionEntry;
  /** Commits a replacement message and makes its branch active in one record. */
  revise(
    event: Extract<SessionEvent, { type: 'message' }>,
    parentId: string | null,
    expectedLeafId: string | null,
  ): SessionEntry;
  context(leafId?: string | null): SessionContext;
  entry(id: string): SessionEntry | undefined;
  latest(owner: RecordOwner, key: string): PluginEntry<unknown> | undefined;
  /** Commit the model-visible content of a previously recorded raw execution. */
  acceptToolResult(executionId: string, content: NativeToolMessage['content']): SessionEntry;
}

/** Non-mutating operations available while inspecting a closed conversation log. */
export type SessionLogReader = Pick<
  SessionLogPort,
  'entries' | 'entry' | 'latest' | 'context' | 'branch' | 'leafId' | 'originalMessage'
>;
