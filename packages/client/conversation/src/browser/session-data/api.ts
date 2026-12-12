import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { Resource, ResourceSnapshot } from '@mini-harness/ui-runtime/resource';
import type { SessionSnapshot, SessionSummary } from '@mini-harness/conversation/stream';
import type { SessionRecord, SessionSearchResult } from '@mini-harness/sessions/identity';
import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import type { executionEndpoints } from '@mini-harness/conversation/endpoints';
import type { InputOf } from '@mini-harness/transport/endpoint';

export type Submission = Omit<InputOf<typeof executionEndpoints.submit>, 'id' | 'target'>;
export type RevisionTarget = Pick<InputOf<typeof executionEndpoints.revise>, 'sourceEntryId' | 'expectedLeafId'>;

export interface SessionState {
  data: Readonly<SessionSnapshot> | undefined;
  /** Stable while streamed assistant text grows; reset on a new source or baseline. */
  partialId: symbol;
  connection: 'loading' | 'connected' | 'reconnecting';
  operation: 'submit' | 'revise' | 'retry' | 'cancel' | 'queue' | 'fork' | undefined;
  error: unknown;
}

/** An identity-stable mirror; each command retains it through settlement, independently of views. */
export interface ClientSession {
  readonly id: string;
  readonly signal: AbortSignal;
  getSnapshot(): Readonly<SessionState>;
  subscribe(listener: () => void): () => void;
  submit(input: Submission, revision?: RevisionTarget): Promise<{ messageId: string }>;
  retry(options?: ModelOptions): Promise<void>;
  cancel(): Promise<void>;
  cancelQueue(item?: string): Promise<void>;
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
  /** Retain one shared model until the consumer aborts. Commands also retain it until they settle. */
  acquire(id: string, consumer: AbortSignal): ClientSession;
  source(id: string | undefined): Observable<Readonly<SessionState> | undefined>;
  refresh(id: string): Promise<void>;
  submit(
    id: string,
    input: Submission,
    revision?: RevisionTarget,
  ): Promise<{ messageId: string }>;
  attachmentSource(
    descriptor: { sessionId: string; attachmentId: string } | undefined,
  ): Observable<ResourceSnapshot<string>>;
  attachment(sessionId: string, attachmentId: string, signal: AbortSignal): Resource<string>;
  subscribe(listener: () => void): () => void;
  create(workspaceId: string, input: Submission): Promise<SessionRecord>;
  rename(id: string, title: string): Promise<void>;
  remove(ids: string[]): Promise<void>;
  search(query: string, signal: AbortSignal): Promise<SessionSearchResult[]>;
  export(ids: string[], signal: AbortSignal): Promise<Blob>;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    miniSessions: ClientSessions;
  }
}
