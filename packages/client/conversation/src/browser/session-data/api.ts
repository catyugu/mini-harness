import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { Resource } from '@mini-harness/ui-runtime/resource';
import type { SessionSummary } from '@mini-harness/conversation/stream';
import type { SessionRecord, SessionSearchResult } from '@mini-harness/sessions/identity';
import type {
  Branches,
  BranchSelectionInput,
  RevisionInput,
  RevisionTarget,
  RetryInput,
  RunSubmission,
} from '@mini-harness/conversation/api';
import type { RunHistory, SessionSnapshot } from '@mini-harness/conversation/stream';

export interface SessionState {
  data: Readonly<SessionSnapshot> | undefined;
  /** Stable while streamed assistant text grows; reset on a new source or baseline. */
  partialId: symbol;
  connection: 'loading' | 'connected' | 'reconnecting';
  operation: 'submit' | 'revise' | 'retry' | 'branch' | 'cancel' | 'queue' | undefined;
  error: unknown;
}

/** An identity-stable mirror owned by Client Sessions, independent of view selection. */
export interface ClientSession {
  readonly id: string;
  readonly signal: AbortSignal;
  getSnapshot(): Readonly<SessionState>;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<boolean>;
  submit(input: Omit<RunSubmission, 'target'>): Promise<{ messageId: string }>;
  revise(input: RevisionInput): Promise<{ messageId: string }>;
  retry(): Promise<RetryInput | undefined>;
  selectBranch(input: BranchSelectionInput): Promise<void>;
  cancel(): Promise<void>;
  cancelQueue(item?: string): Promise<void>;
  history(leafId: string | null, signal: AbortSignal): Promise<RunHistory>;
  branches(signal: AbortSignal): Promise<Branches>;
  fork(sourceEntryId: string): Promise<SessionRecord>;
}

export interface CurrentSession {
  readonly identity: Observable<string | undefined>;
  readonly signal: AbortSignal;
  current(): ClientSession | undefined;
  getSnapshot(): Readonly<SessionState> | undefined;
  subscribe(listener: () => void): () => void;
}

export interface ClientSessions {
  readonly receipts: Observable<ReadonlyMap<string, string>>;
  markViewed(id: string, result: string): void;
  readonly current: CurrentSession;
  getSnapshot(): readonly SessionSummary[];
  find(id: string | undefined): SessionSummary | undefined;
  /** Retain one shared model until the consumer aborts. The last release stops synchronization. */
  acquire(id: string, consumer: AbortSignal): ClientSession;
  refresh(id: string): Promise<void>;
  submit(
    id: string,
    input: Omit<RunSubmission, 'target'>,
    revision?: RevisionTarget,
  ): Promise<{ messageId: string }>;
  attachment(sessionId: string, attachmentId: string, signal: AbortSignal): Resource<string>;
  subscribe(listener: () => void): () => void;
  create(workspaceId: string, input: Omit<RunSubmission, 'target'>): Promise<SessionRecord>;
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
