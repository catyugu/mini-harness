import type { ModelChoice, ModelOptions, ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
import type { Attachment, InputSource, MessageOrigin } from '@mini-harness/input/message';
import type { LiveRecord, RunEvent, RunHistory, ToolProgress } from './shared/stream.ts';
import type { RecordPublisher } from '@mini-harness/sessions/display-record';
export { defaultMessageMode, messageModes } from './shared/queue.ts';
export type { MessageMode, QueueEntry } from './shared/queue.ts';
export { isRunning } from './shared/run-state.ts';
export type { RunInfo } from './shared/run-state.ts';
import type { MessageMode, QueueEntry } from './shared/queue.ts';
import type { Context } from 'mini-harness/cordis';
import type { TaskContext, TaskHandle, TaskOptions } from '@mini-harness/tasks/api';
import type { RunInfo } from './shared/run-state.ts';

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

export interface SendReceipt {
  messageId: string;
  taskId?: string;
  run?: RunInfo;
  queue: QueueEntry[];
}

type RunPolicy = Pick<TaskOptions, 'pool' | 'provider'>;

export interface ConversationExecutionPort {
  readonly events: EventTarget;
  current(id: string): TaskHandle | undefined;
  /** Publish live records to this exact run, never a newer run of the same session. */
  liveRecords(id: string, runId: string): RecordPublisher;
  activity(id: string): { partial: string; tools: ToolProgress[]; records: LiveRecord[] };
  info(id: string): RunInfo | undefined;
  /** List durable terminal states without loading Assistant messages. */
  settlements(id: string): RunInfo[];
  wait(
    id: string,
    waitFor: ((taskId: string) => Promise<void>) | undefined,
    signal: AbortSignal,
  ): Promise<RunInfo | undefined>;
  /** Execute provider-owned work in the conversation's exclusive lane and agent scope. */
  runTask<T>(
    provider: Context,
    id: string,
    work: (ctx: Context, task: TaskContext) => Promise<T>,
  ): Promise<T>;
  send(id: string, input: RunSubmission): SendReceipt;
  stop(id: string): boolean;
  reviseAndStart(id: string, input: RevisionInput): Promise<RunInfo>;
  retryInput(id: string, runId: string): RetryInput | undefined;
  history(id: string, leafId?: string | null): RunHistory | undefined;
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
  queue(id: string, strict?: boolean): QueueEntry[];
  cancelQueue(id: string, itemId?: string, signal?: AbortSignal): Promise<QueueEntry[]>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessConversationExecution: ConversationExecutionPort;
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
    'run-started': { type: 'run-started'; sessionId: string; run: RunInfo };
    'run-ended': { type: 'run-ended'; sessionId: string; run: RunInfo; answer?: string };
    'input-accepted': {
      type: 'input-accepted';
      sessionId: string;
      inputEntryId: string;
      parentId?: string | null;
      source: InputSource;
      runSource: InputSource;
      model?: ModelChoice;
    };
  }
}
