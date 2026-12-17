import type {
  InputTarget,
  RunSubmission,
  UserRetry,
  RevisionInput,
  BranchSelectionInput,
} from '@mini-harness/conversation-submission';
import type { SessionEvent } from '@mini-harness/session-event';
import type { SessionCreation } from '@mini-harness/sessions';
import type { LogRecord } from '@mini-harness/session-log';
import type { InputPart } from '@mini-harness/input/shared';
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
} from '@mini-harness/conversation-stream';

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
    /** Select the default mode of a user submission without an explicit mode. */
    'runs/default-message-mode'(this: Context): MessageMode | undefined;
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

export { default } from './conversation.ts';
