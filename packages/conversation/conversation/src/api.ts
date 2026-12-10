import type { SessionEvent } from './session-events.ts';
export { sessionEvent } from './session-events.ts';
export type { SessionEvent } from './session-events.ts';
import type { SessionCreation } from '@mini-harness/sessions/records';
import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import type { ModelFailure } from '@mini-harness/llm/request';
import type { Attachment, MessageOrigin } from '@mini-harness/input/message';
import type { PluginRecord } from '@mini-harness/sessions/log-api';
import type { HashedBytes } from '@mini-harness/platform/content-address';
import type { Context } from 'mini-harness/cordis';
import type { TaskContext, TaskHandle, TaskOptions } from '@mini-harness/tasks/api';
import type {
  MessageMode,
  QueueEntry,
  SessionEvent as SessionDelta,
  SessionSnapshot,
  SessionSummary,
  RunHistory,
  RunInfo,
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

export type RevisionInput = MessageInput & ModelOptions & RevisionTarget & { messageId?: string };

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
  attachments: readonly HashedBytes[];
}

type RunPolicy = Pick<TaskOptions, 'pool'>;

export interface ConversationPort {
  /** Bind model retries to the execution scope and its lifetime. */
  retryPolicy(scope: Context, sessionId: string): (failure: ModelFailure) => Promise<number | undefined>;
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
  /** Return the current reason to reject user input and suspend Inbox delivery. */
  inputRestriction(id: string): string | undefined;
  /** Accept an input and return its stable message ID, including on an idempotent retry. */
  send(id: string, input: RunSubmission): string;
  /** Publish an asynchronous, idempotent plugin event independently of the Inbox. */
  postEvent(id: string, event: SessionEvent): void;
  hasEvent(id: string, event: Pick<SessionEvent, 'namespace' | 'key'>): boolean;
  /** Prepare an ordinary Inbox record for atomic session initialization. */
  prepare(input: Omit<RunSubmission, 'target'> & { mode: MessageMode }): PreparedSubmission;
  /** Dispatch pending input when unrestricted and return the live Run. */
  wake(id: string): TaskHandle<void> | undefined;
  /** Pause the Inbox and cancel only the matching live Run. */
  stop(id: string, runId: string): boolean;
  revise(id: string, input: RevisionInput): string;
  /** Continue an accepted Run on its existing history without resubmitting user input. */
  retry(id: string, runId: string, expectedLeafId: string | null): void;
  /** Recover an input that failed before delivery, for explicit resubmission. */
  retryInput(id: string, runId: string): RetryInput | undefined;
  selectBranch(id: string, input: BranchSelectionInput): void;
  /** Read the history position immediately before the Assistant message that issued a tool call. */
  toolCallParent(id: string, runId: string, callId: string): string | null;
  history(id: string, leafId?: string | null): RunHistory;
  search(
    query: string,
    signal: AbortSignal,
  ): Promise<import('@mini-harness/sessions/identity').SessionSearchResult[]>;
  summary(id: string): SessionSummary;
  summaries(ids?: readonly string[]): SessionSummary[];
  create(
    input: Omit<RunSubmission, 'target'> & Pick<SessionCreation, 'workspaceId' | 'options'>,
  ): Promise<{ session: SessionSummary; messageId: string }>;
  branches(id: string): Branches;
  snapshot(id: string): SessionSnapshot;
  /** Read one settled run and its answer from the original Assistant message. */
  result(id: string, runId: string): { run: RunInfo; answer?: string } | undefined;
  watch(
    id: string,
    after: number,
    epoch: string | undefined,
    emit: (event: SessionDelta) => void,
    end?: () => void,
  ): () => void;
  cancelQueue(id: string, itemId?: string, signal?: AbortSignal): QueueEntry[];
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessConversation: ConversationPort;
  }
  interface Events {
    'conversation/execution-changed'(id: string): void;
    /** A scoped provider may reject user input and suspend Inbox delivery. */
    'conversation/input-restriction'(sessionId: string): string | undefined;
    'conversation/input-restriction-changed'(sessionId: string): void;
    'conversation/waiting-for-user'(sessionId: string): true | void;
    'conversation/waiting-for-user-changed'(sessionId: string): void;
    'runs/ended'(run: RunInfo): void | Promise<void>;
    'runs/setup'(target: Context, sessionId: string, signal: AbortSignal): void | Promise<void>;
    'runs/policy'(sessionId: string): RunPolicy | undefined;
  }
}
