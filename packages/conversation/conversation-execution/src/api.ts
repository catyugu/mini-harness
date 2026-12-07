import type { ModelChoice, ModelOptions } from '@mini-harness/llm/vocabulary';
import type { Attachment, InputSource, MessageOrigin } from '@mini-harness/input/message';
import type { SessionOrigin, SessionRecord } from '@mini-harness/sessions/identity';
import type { PluginRecord } from '@mini-harness/sessions/log-api';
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
  /** Browser input targets the displayed settled history or a live Run. */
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
  branches: { leafId: string | null; summary: string; timestamp: string | null }[];
}

export interface ForkInput {
  sourceEntryId: string | null;
  ownerId: string | null;
  title?: string;
}

export interface RunReceipt {
  sessionId: string;
  runId: string;
}

export interface ConversationStart {
  ownerId: string | null;
  origin: SessionOrigin | null;
  title: string;
  input: MessageInput & ModelOptions & { origin?: MessageOrigin };
  initialize?: (receipt: Readonly<RunReceipt>) => readonly PluginRecord[];
}

type RunPolicy = Pick<TaskOptions, 'pool' | 'provider'>;

export interface ConversationExecutionPort {
  readonly events: EventTarget;
  /** Live Task handle, available after the admitted Run launches. */
  currentRun(id: string): TaskHandle<void> | undefined;
  /** Live Run, queued initial admission, or latest settlement on the selected branch. */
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
  /** Publish a Session with its initial Run and opening input already saved. */
  createAndStart(input: ConversationStart): Promise<RunReceipt>;
  /** Pause the Inbox and cancel only the matching live Run. */
  stop(id: string, runId: string): boolean;
  reviseAndStart(id: string, input: RevisionInput): Promise<RunInfo>;
  /** Recover the current failed Run's effective submission for explicit resubmission. */
  retryInput(id: string, runId: string): RetryInput | undefined;
  selectBranch(id: string, input: BranchSelectionInput): void;
  fork(id: string, input: ForkInput): Promise<SessionRecord>;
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

export interface AcceptedInput {
  sessionId: string;
  inputEntryId: string;
  ownerId: string | null;
  source: InputSource;
  runSource: InputSource;
  model?: ModelChoice;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessConversationExecution: ConversationExecutionPort;
  }
  interface Events {
    /** The conversation's committed Inbox changed. */
    'conversation/inbox-changed'(sessionId: string): void;
    /** Resolve the source's native tool restriction for a new fork. */
    'conversation/fork-initialization'(sessionId: string): PluginRecord | undefined;
    'conversation/waiting-for-user'(sessionId: string): true | void;
    'conversation/waiting-for-user-changed'(sessionId: string): void;
    'runs/input-accepted'(input: AcceptedInput): void | Promise<void>;
    'runs/ended'(run: RunInfo): void | Promise<void>;
    'runs/setup'(
      target: Context,
      sessionId: string,
      signal: AbortSignal,
    ): void | (() => void | Promise<void>) | Promise<void | (() => void | Promise<void>)>;
    'runs/policy'(sessionId: string): RunPolicy | undefined;
  }
}
