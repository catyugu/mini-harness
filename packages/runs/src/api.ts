import type { ModelChoice, ModelOptions } from '@mini-harness/llm/vocabulary';
import type { Attachment, InputSource, MessageOrigin } from '@mini-harness/input/message';
import type { LiveRecord, RunEvent, RunHistory, RunStreamEvent, ToolProgress } from './shared/stream.ts';
import type { RecordPublisher } from '@mini-harness/sessions/display-record';
export { defaultMessageMode, messageModes } from './shared/queue.ts';
export type { MessageMode } from './shared/queue.ts';
export type { MessageOrigin } from '@mini-harness/input/message';
import type { MessageMode, QueueEntry } from './shared/queue.ts';
import type { Context } from 'mini-harness/cordis';
import type { TaskContext, TaskHandle, TaskOptions } from '@mini-harness/tasks/api';
import type { RunInfo } from './shared/run-state.ts';

export interface RunInput extends ModelOptions {
  message: string;
  attachments?: Attachment[];
}

export interface RunSubmission extends RunInput {
  mode?: MessageMode;
  origin?: MessageOrigin;
  messageId?: string;
}

export interface RunRevision {
  sourceEntryId: string;
  expectedLeafId: string | null;
}

export interface RetryInput extends RunInput {
  model?: ModelChoice;
  attachments: Attachment[];
  missing: string[];
}

export interface SendReceipt {
  messageId: string;
  taskId?: string;
  run?: RunInfo;
  queue: QueueEntry[];
}

export type RunPolicy = Pick<TaskOptions, 'pool' | 'provider'>;

export interface RunWork extends TaskContext {
  publish(event: RunStreamEvent): void;
}

export interface RunPort {
  readonly events: EventTarget;
  current(id: string): TaskHandle | undefined;
  /** Publish live records to this exact run, never a newer run of the same session. */
  liveRecords(id: string, runId: string): RecordPublisher;
  activity(id: string): { partial?: string; tools: ToolProgress[]; records: LiveRecord[] };
  info(id: string): RunInfo | undefined;
  /** List durable terminal states without loading Assistant messages. */
  settlements(id: string): RunInfo[];
  settlement(id: string, runId: string): RunInfo | undefined;
  assertOpen(): void;
  assertIdle(id: string): void;
  tracked(id: string): boolean;
  publishBranch(id: string, event: import('@mini-harness/sessions/display-record').RecordAppend): void;
  start<T>(id: string, work: (ctx: Context, run: RunWork) => Promise<T>): TaskHandle<T>;
  wait(
    id: string,
    waitFor: ((taskId: string) => Promise<void>) | undefined,
    signal: AbortSignal,
  ): Promise<RunInfo | undefined>;
  watch(
    id: string,
    runId: string,
    after: number,
    history: () => RunHistory,
    emit: (event: RunEvent) => void,
    end?: () => void,
  ): () => void;
  /** Execute provider-owned work in the conversation's exclusive lane and agent scope. */
  runTask<T>(
    provider: Context,
    id: string,
    work: (ctx: Context, signal: AbortSignal, taskId: string) => Promise<T>,
  ): Promise<T>;
}

export interface ConversationExecutionPort {
  send(id: string, input: RunSubmission): SendReceipt;
  stop(id: string): boolean;
  reviseAndStart(id: string, input: RunInput & RunRevision & { removedImages?: number[] }): Promise<RunInfo>;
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
    harnessRuns: RunPort;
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
