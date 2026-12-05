import type { ModelChoice, ModelOptions, ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
import type { Attachment, InputSource, MessageOrigin } from '@mini-harness/input/message';
import type { Context } from 'mini-harness/cordis';
import type { TaskContext, TaskHandle, TaskOptions } from '@mini-harness/tasks/api';
import type {
  MessageMode,
  QueueEntry,
  RunEvent,
  RunHistory,
  RunInfo,
  RunProjection,
} from './shared/stream.ts';

export { defaultMessageMode, messageModes, isRunning } from './shared/stream.ts';
export type { MessageMode, QueueEntry, RunInfo } from './shared/stream.ts';

interface MessageInput {
  message: string;
  attachments?: Attachment[];
}

export interface RunSubmission extends MessageInput, ModelOptions {
  mode?: MessageMode;
  origin?: MessageOrigin;
  messageId?: string;
}

export interface RevisionTarget {
  sourceEntryId: string;
  expectedLeafId: string | null;
}

export interface RevisionInput extends MessageInput, ModelOptions, RevisionTarget {
  removedImages?: number[];
}

export interface RetryInput extends MessageInput, Partial<ResolvedModelOptions> {
  attachments: Attachment[];
  missing: string[];
}

export type InboxPolicy = (
  origin: MessageOrigin,
  requestedMode: MessageMode | undefined,
  pending: number,
) => MessageMode;

type RunPolicy = Pick<TaskOptions, 'pool' | 'provider'>;

export interface ConversationExecutionPort {
  readonly events: EventTarget;
  currentRun(id: string): TaskHandle<void> | undefined;
  /** Latest Run metadata without loading history or its answer. */
  info(id: string): RunInfo | undefined;
  /** List durable terminal states without loading Assistant messages. */
  settlements(id: string): RunInfo[];
  /** Execute provider-owned work in the conversation's exclusive lane and agent scope. */
  runTask<T>(
    provider: Context,
    id: string,
    work: (ctx: Context, task: TaskContext) => Promise<T>,
  ): TaskHandle<T>;
  /** Accept an input and return its stable message ID, including on an idempotent retry. */
  send(id: string, input: RunSubmission): string;
  /** Pause the Inbox and cancel only the matching live Run. */
  stop(id: string, runId: string): boolean;
  reviseAndStart(id: string, input: RevisionInput): Promise<RunInfo>;
  retryInput(id: string, runId: string): RetryInput | undefined;
  history(id: string, leafId?: string | null): RunHistory;
  snapshot(id: string): RunProjection;
  /** Read one settled run and its answer from the original Assistant message. */
  result(id: string, runId: string): { run: RunInfo; answer?: string } | undefined;
  watch(
    id: string,
    runId: string,
    after: number,
    emit: (event: RunEvent) => void,
    end?: () => void,
  ): () => void;
  hasInbox(id: string, messageId: string): boolean;
  queue(id: string): QueueEntry[];
  cancelQueue(id: string, itemId?: string, signal?: AbortSignal): QueueEntry[];
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessConversationExecution: ConversationExecutionPort;
    harnessInboxPolicy: InboxPolicy;
  }
  interface Events {
    'runs/setup'(
      target: Context,
      sessionId: string,
      signal: AbortSignal,
    ): void | (() => void | Promise<void>) | Promise<void | (() => void | Promise<void>)>;
    'runs/policy'(sessionId: string): RunPolicy | undefined;
  }
}

declare module '@mini-harness/plugin-api/observations' {
  interface CapabilityObservations {
    'run-ended': { type: 'run-ended'; sessionId: string; run: RunInfo };
    'input-accepted': {
      type: 'input-accepted';
      sessionId: string;
      inputEntryId: string;
      parentId: string | null;
      source: InputSource;
      runSource: InputSource;
      model?: ModelChoice;
    };
  }
}
