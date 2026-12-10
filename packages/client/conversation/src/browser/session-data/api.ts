import type { SessionSummary } from '@mini-harness/conversation/session-data';
import type { SessionRecord, SessionSearchResult } from '@mini-harness/sessions/identity';
import type {
  Branches,
  BranchSelectionInput,
  RevisionInput,
  RetryInput,
  RunSubmission,
} from '@mini-harness/conversation-execution/api';
import type {
  QueueEntry,
  RunActivity,
  RunHistory,
  RunHistoryEntry,
  RunInfo,
} from '@mini-harness/conversation-execution/stream';

export interface SessionState extends RunActivity {
  /** While this identity is unchanged, partial only grows by appending text. */
  partialId: symbol;
  history:
    | (Omit<Readonly<RunHistory>, 'timeline'> & { readonly timeline: readonly RunHistoryEntry[] })
    | undefined;
  run: Readonly<RunInfo> | undefined;
  queue: readonly Readonly<QueueEntry>[];
  status: 'idle' | 'loading' | 'cancelling' | 'reconnecting';
  mutating: boolean;
  loadError: unknown;
  connectionError: unknown;
}

/** An identity-stable mirror owned by Client Sessions, independent of view selection. */
export interface ClientSession {
  readonly id: string;
  readonly signal: AbortSignal;
  getSnapshot(): Readonly<SessionState>;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<boolean>;
  submit(input: RunSubmission & { target: NonNullable<RunSubmission['target']> }): Promise<void>;
  revise(input: RevisionInput): Promise<RunInfo>;
  retry(runId: string, expectedLeafId: string | null): Promise<void>;
  selectBranch(input: BranchSelectionInput): Promise<void>;
  cancel(): Promise<void>;
  cancelQueue(item?: string): Promise<void>;
  history(leafId: string | null, signal: AbortSignal): Promise<RunHistory>;
  branches(signal: AbortSignal): Promise<Branches>;
  fork(sourceEntryId: string): Promise<SessionRecord>;
  retryInput(runId: string, signal: AbortSignal): Promise<RetryInput | null>;
}

export interface ClientSessions {
  getSnapshot(): readonly SessionSummary[];
  find(id: string | undefined): SessionSummary | undefined;
  /** Retain one shared model until the consumer aborts. The last release stops synchronization. */
  acquire(id: string, consumer: AbortSignal): ClientSession;
  refresh(id: string): Promise<void>;
  readAttachment(sessionId: string, attachmentId: string, signal: AbortSignal): Promise<string>;
  subscribe(listener: () => void): () => void;
  create(workspaceId: string, options: Record<string, unknown>): Promise<SessionRecord>;
  rename(id: string, title: string): Promise<void>;
  remove(ids: string[]): Promise<void>;
  search(query: string, signal: AbortSignal): Promise<SessionSearchResult[]>;
  export(ids: string[], signal: AbortSignal): Promise<Blob>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniSessions: ClientSessions;
  }
}
