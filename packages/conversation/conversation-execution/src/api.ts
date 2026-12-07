import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import type { Attachment, MessageOrigin } from '@mini-harness/input/message';
import type { PluginRecord } from '@mini-harness/sessions/log-api';
import type { SessionAttachment } from '@mini-harness/sessions/persistence';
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
  /** HTTP input requires a displayed history position or a live Run; native delivery may omit it. */
  target?: { leafId: string | null } | { runId: string };
}

export interface RevisionTarget {
  sourceEntryId: string;
  expectedLeafId: string | null;
}

export interface RevisionInput extends MessageInput, ModelOptions, RevisionTarget {
  removedImages?: number[];
}

export interface RetryInput extends MessageInput, ModelOptions {
  attachments: Attachment[];
  missing: string[];
}

export interface BranchSelectionInput {
  leafId: string | null;
  expectedLeafId: string | null;
}

export interface Branches {
  leafId: string | null;
  heads: string[];
}

export interface PreparedSubmission {
  messageId: string;
  record: PluginRecord;
  attachments: readonly SessionAttachment[];
}

type RunPolicy = Pick<TaskOptions, 'pool'>;

export interface ConversationExecutionPort {
  readonly events: EventTarget;
  /** Live Task handle, available after the admitted Run launches. */
  currentRun(id: string): TaskHandle<void> | undefined;
  /** Live Run or latest settlement on the selected branch. */
  info(id: string): RunInfo | undefined;
  /** List durable terminal states without loading Assistant messages. */
  settlements(id: string): RunInfo[];
  /** Execute provider-owned work in the conversation's exclusive lane and agent scope. */
  runTask<T>(
    provider: Context,
    id: string,
    work: (ctx: Context, task: TaskContext) => Promise<T>,
  ): TaskHandle<T>;
  /** Return the current reason to suspend input for this conversation. */
  inputRestriction(id: string): string | undefined;
  /** Accept an input and return its stable message ID, including on an idempotent retry. */
  send(id: string, input: RunSubmission): string;
  /** Prepare an ordinary Inbox record for atomic session initialization. */
  prepare(input: Omit<RunSubmission, 'target'> & { mode: MessageMode }): PreparedSubmission;
  /** Admit committed pending input, or return the live Run. */
  wake(id: string): TaskHandle<void> | undefined;
  /** Pause the Inbox and cancel only the matching live Run. */
  stop(id: string, runId: string): boolean;
  reviseAndStart(id: string, input: RevisionInput): Promise<RunInfo>;
  /** Recover the current failed Run's effective submission for explicit resubmission. */
  retryInput(id: string, runId: string): RetryInput | undefined;
  selectBranch(id: string, input: BranchSelectionInput): void;
  /** Read the history position immediately before the Assistant message that issued a tool call. */
  toolCallParent(id: string, runId: string, callId: string): string | null;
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
  }
  interface Events {
    /** The conversation's committed Inbox changed. */
    /** A scoped provider may suspend input admission and delivery. */
    'conversation/input-restriction'(sessionId: string): string | undefined;
    'conversation/input-restriction-changed'(sessionId: string): void;
    /** Choose how to deliver a submission and observe it after the Inbox commit. */
    'conversation/input-routing'(
      sessionId: string,
      origin: Readonly<MessageOrigin>,
    ): { mode: MessageMode; accepted(): void } | undefined;
    'conversation/inbox-changed'(sessionId: string): void;
    'conversation/waiting-for-user'(sessionId: string): true | void;
    'conversation/waiting-for-user-changed'(sessionId: string): void;
    'runs/ended'(run: RunInfo): void | Promise<void>;
    'runs/setup'(
      target: Context,
      sessionId: string,
      signal: AbortSignal,
    ): void | (() => void | Promise<void>) | Promise<void | (() => void | Promise<void>)>;
    'runs/policy'(sessionId: string): RunPolicy | undefined;
  }
}
