import type { Static } from 'typebox';
import type { SubmissionTarget } from './shared/wire.ts';
import type { SessionEvent } from './session-events.ts';
export { sessionEvent } from './session-events.ts';
export { inputPresentation } from './inbox.ts';
export { transcriptMessage, isUserRecord, deliveredMessage, transcriptSelection } from './transcript.ts';
export { toolExecution, originalToolExecution, deliveredToolResult } from './tool-journal.ts';
export type { SessionEvent } from './session-events.ts';
export type {
  PreparedInput,
  PreparedDelivery,
  PrepareDelivery,
  RunExecutionInput,
  RunExecution,
} from './execution-api.ts';
export type {
  StepContext,
  InputContext,
  ProjectedMessage,
  ToolPresentationActivity,
} from './execution-events.ts';
import type { SessionCreation } from '@mini-harness/sessions';
import type { LogRecord } from '@mini-harness/session-log';
import type { ModelOptions } from '@mini-harness/llm';
import type { InputPart, MessageOrigin } from '@mini-harness/input';
import type { Context } from '@mini-harness/cordis';
import type { RecordPublisher } from '@mini-harness/record-presentation';
import type { TaskContext, TaskHandle, TaskOptions } from '@mini-harness/tasks';
import type {
  MessageMode,
  InboxEntry,
  SessionEvent as SessionDelta,
  SessionSnapshot,
  SessionSummary,
  RunHistory,
  RunInfo,
} from './shared/stream.ts';

export { defaultMessageMode, messageModes, isRunning } from './shared/stream.ts';
export type { MessageMode, InboxEntry, RunInfo } from './shared/stream.ts';

export interface InputTarget {
  readonly messageId: string;
  readonly workspaceId: string | null;
  readonly sessionId?: string;
  readonly sourceEntryId?: string;
  readonly client: string;
}
export interface RunSubmission extends ModelOptions {
  message: string;
  /** Admitted exactly once, after the idempotency check. */
  compose?: (messageId: string) => readonly InputPart[];
  /** Exact submitted content for replay comparison, before resolving transient references. */
  fingerprint?: string;
  mode?: MessageMode;
  origin?: MessageOrigin;
  messageId?: string;
  /** HTTP input requires a displayed history position or a live Run; native delivery may omit it. */
  target?: Static<typeof SubmissionTarget>;
}

/** Only user requests may reopen a failed delivery. Plugins submit follow-ups through send. */
export interface UserRetry extends ModelOptions {
  origin: { source: 'user' };
  message: string;
}

export interface RevisionTarget {
  sourceEntryId: string;
  expectedLeafId: string | null;
}

export type RevisionInput = Pick<RunSubmission, 'message' | 'compose' | 'messageId' | 'fingerprint'> &
  ModelOptions &
  RevisionTarget;

export interface BranchSelectionInput {
  leafId: string | null;
  expectedLeafId: string | null;
}

export interface ConversationPort {
  /** Live Task handle, available after the admitted Run launches. */
  currentRun(id: string): TaskHandle<void> | undefined;
  /** Live Run or latest settlement on the selected branch. */
  info(id: string): RunInfo | undefined;
  /** List durable terminal states without loading Assistant messages. */
  settlements(id: string): RunInfo[];
  /** Execute caller-owned work in the conversation's exclusive lane and agent scope. */
  runTask<T>(id: string, work: (ctx: Context, task: TaskContext) => Promise<T>): TaskHandle<T>;
  /** Publish records in the current task under the caller's own activation. */
  records(id: string): RecordPublisher;
  /** Return the current reason to reject user input and suspend Inbox delivery. */
  inputRestriction(id: string): string | undefined;
  /** Accept an input and return its stable message ID, including on an idempotent retry. */
  send(id: string, input: RunSubmission): string;
  /** Publish an asynchronous, idempotent plugin event independently of the Inbox. */
  postEvent(id: string, event: SessionEvent): void;
  hasEvent(id: string, event: Pick<SessionEvent, 'namespace' | 'key'>): boolean;
  /** Prepare records for atomic session initialization. */
  prepare(input: Omit<RunSubmission, 'target'> & { mode: MessageMode }): readonly LogRecord[];
  /** Dispatch pending input when unrestricted and return the live Run. */
  wake(id: string): TaskHandle<void> | undefined;
  /** Cancel only the matching live session task; pause the Inbox for an Agent Run. */
  stop(id: string, taskId: string): boolean;
  revise(id: string, input: RevisionInput): string;
  /** Retry failed delivery with the same Message ID, or continue a delivered Run on its existing branch. */
  retry(id: string, runId: string, expectedLeafId: string | null, request: UserRetry): void;
  selectBranch(id: string, input: BranchSelectionInput): void;
  /** Read the history position immediately before the Assistant message that issued a tool call. */
  toolCallParent(id: string, runId: string, callId: string): string | null;
  history(id: string, leafId?: string | null): RunHistory;
  summary(id: string): SessionSummary;
  create(
    input: Omit<RunSubmission, 'target'> & Pick<SessionCreation, 'workspaceId' | 'options'>,
  ): Promise<{ session: SessionSummary; messageId: string }>;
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
  cancelQueue(id: string, itemId?: string, signal?: AbortSignal): InboxEntry[];
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessConversation: ConversationPort;
  }
  interface Events {
    /** Resolve a named, bounded reference in the authenticated submission, not on replay. */
    'conversation/compose'(key: string, reference: string, target: InputTarget): InputPart | undefined;
    'conversation/execution-changed'(id: string): void;
    /** A scoped provider may reject user input and suspend Inbox delivery. */
    'conversation/input-restriction'(sessionId: string): string | undefined;
    'conversation/input-restriction-changed'(sessionId: string): void;
    /** Query scoped observers with the committed leaf, including null for an empty branch. */
    'conversation/waiting-for-user'(sessionId: string, leafId: string | null): true | void;
    'conversation/waiting-for-user-changed'(sessionId: string): void;
    'runs/ended'(run: RunInfo): void | Promise<void>;
    'runs/setup'(target: Context, sessionId: string, signal: AbortSignal): void | Promise<void>;
    'runs/policy'(sessionId: string): Pick<TaskOptions, 'pool'> | undefined;
  }
}
