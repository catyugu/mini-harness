import type { LocalizedText } from '@mini-harness/localized-text';
import type { ViewMessage } from '@mini-harness/transcript-view';
import type { ModelOptions } from '@mini-harness/llm';
import type { RevisionTarget, RunSubmission } from '@mini-harness/conversation-submission';
import type { LiveRecord } from '@mini-harness/record-presentation';
import type { SessionSummary, SessionSnapshot } from '@mini-harness/conversation-stream';
import type { Observable } from '@mini-harness/ui-runtime';
import type { SessionRecord, SessionSearchResult } from '@mini-harness/session-data';

export interface SelectionState {
  workspaceId: string | undefined;
  sessionId: string | undefined;
}

export interface SelectionPort extends Observable<Readonly<SelectionState>> {
  readonly selectedWorkspace: string | undefined;
  readonly activeConversation: string | undefined;
  scope(): { workspaceId: string; sessionId: string | undefined } | undefined;
  selectWorkspace(id: string): void;
  selectConversation(id: string): void;
  removeConversations(ids: string[]): Promise<void>;
  clearConversation(): void;
}

export interface ComposerCommand {
  name: string;
  description: LocalizedText;
  group?: LocalizedText;
  /** Additional prefixes that find this command in the palette. */
  aliases?: readonly string[];
  /** With no callback the palette inserts the command for the next message. */
  run?: () => void | Promise<void>;
}

export interface Suggestion {
  label: string;
  description?: LocalizedText;
  group?: LocalizedText;
  icon?: 'file' | 'folder' | 'folder-open';
  depth?: number;
  expanded?: boolean;
  run(complete?: boolean): void;
}
export interface Completion {
  query: string;
  signal: AbortSignal;
  show(entries: Suggestion[], emptyText?: string): void;
  /** Replace the token; complete keeps the new token available for further completion. */
  replace(text: string, mode?: 'complete'): void;
}
export type Completer = (request: Completion) => void | Promise<void>;

export interface EditInput {
  sessionId: string;
  message: Extract<ViewMessage, { role: 'user' }>;
  expectedLeafId: string | null;
}

export type DraftSubmission = Omit<RunSubmission, 'target' | 'compose' | 'fingerprint'> & {
  references?: Record<string, string>;
};

export interface ComposerDraft {
  readonly text: string;
  readonly draftId: string;
  readonly workspaceId: string | null;
  readonly sessionId?: string;
  readonly options: Readonly<ModelOptions>;
  readonly revision?: Readonly<RevisionTarget>;
  readonly blocked: boolean;
  readonly hasInput: boolean;
  readonly awaitingAcceptance: boolean;
  readonly submissionError?: unknown;
}

export interface ComposerModel {
  getSnapshot(): Readonly<ComposerDraft>;
  subscribe(listener: () => void): () => void;
  insert(text: string): void;
  setText(text: string, start?: number, end?: number): void;
  cursor(): number;
  /** A contribution changed its availability. */
  refresh(): void;
  discard(): void;
  setOptions(options: ModelOptions): void;
  beginEdit(input: EditInput, signal: AbortSignal): Promise<void>;
  cancelEdit(): void;
  /** Submission failures are published on the originating draft. */
  send(): Promise<void>;
  isCommand(): boolean;
  completer(trigger: string): Completer | undefined;
  command(command: ComposerCommand): () => void;
  completion(trigger: string, complete: Completer): () => void;
}

declare module '@mini-harness/cordis' {
  interface Context {
    miniComposer: ComposerModel;
  }
  interface Events {
    'conversation/draft-options'(workspaceId: string, options: Record<string, unknown>): void;
    'conversation/created'(workspaceId: string, options: Readonly<Record<string, unknown>>): void;
    'composer/changed'(focus: boolean): void;
    'composer/has-input'(draftId: string): true | undefined;
    'composer/blocked'(draftId: string): true | undefined;
    'composer/submit'(draftId: string, references: Map<string, string>): void | Promise<void>;
    'composer/edit'(
      draftId: string,
      input: EditInput,
      pending: Set<string>,
      signal: AbortSignal,
    ): void | Promise<void>;
    'composer/closed'(draftId: string): void;
    'conversation/summary'(parts: Readonly<Record<string, unknown>>): string | undefined;
    'composer/completions-changed'(): void;
    'composer/focus'(): void;
    'conversation/feedback'(message: unknown): void;
  }
}

declare module '@mini-harness/ui-slots' {
  interface SlotMap {
    'conversation.composer': { kind: 'list'; scope: 'optional-resource' };
    'conversation.composer-body': { kind: 'list'; scope: 'optional-resource' };
    'conversation.user-content': {
      kind: 'list';
      scope: 'resource';
      props: { parts: Readonly<Record<string, unknown>> };
    };
    'conversation.composer-policy': { kind: 'single'; scope: 'optional-resource' };
    'conversation.composer-submit': {
      kind: 'single';
      scope: 'optional-resource';
      props: { disabled: boolean; label: string };
    };
    'conversation.composer-primary': { kind: 'single'; scope: 'optional-resource' };
    'conversation.composer-header': { kind: 'list'; scope: 'optional-resource' };
    'conversation.composer-footer': { kind: 'list'; scope: 'optional-resource' };
    'conversation.editor': {
      kind: 'chain';
      scope: 'optional-resource';
      props: { running: boolean; hasInput: boolean };
    };
    'conversation.hero.frame': { kind: 'hoc'; scope: 'optional-resource'; props: { hero: boolean } };
  }
}

export type MessageFooterTarget =
  | {
      readonly type: 'user-message';
      readonly message: Extract<ViewMessage, { role: 'user' }>;
      readonly rawText: string;
    }
  | {
      readonly type: 'assistant-turn';
      readonly messages: readonly [
        Extract<ViewMessage, { role: 'assistant' }>,
        ...Extract<ViewMessage, { role: 'assistant' }>[],
      ];
      readonly rawText: string;
    };

export interface MessageFooterContext {
  readonly signal: AbortSignal;
  readonly sessionId: string;
  readonly leafId: string | null;
  readonly target: MessageFooterTarget;
}

export interface RecordPlacement {
  placement: 'turn' | 'standalone';
}

export interface RecordViewProps {
  readonly record: LiveRecord;
  readonly signal: AbortSignal;
}

declare module '@mini-harness/ui-slots' {
  interface SlotMap {
    'workspace.welcome': { kind: 'single'; scope: 'root' };
    'conversation.history': { kind: 'single'; scope: 'resource' };
    'conversation.record': {
      kind: 'keyed';
      scope: 'resource';
      props: Pick<RecordViewProps, 'record'>;
      metadata?: RecordPlacement;
    };
    'conversation.message-footer': {
      kind: 'list';
      scope: 'resource';
      props: Omit<MessageFooterContext, 'signal' | 'sessionId'>;
    };
  }
}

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
  submit(input: DraftSubmission, revision?: RevisionTarget): Promise<{ messageId: string }>;
  retry(options?: ModelOptions): Promise<void>;
  cancel(taskId: string): Promise<void>;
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
  submit(id: string, input: DraftSubmission, revision?: RevisionTarget): Promise<{ messageId: string }>;
  subscribe(listener: () => void): () => void;
  create(workspaceId: string, input: DraftSubmission): Promise<SessionRecord>;
  rename(id: string, title: string): Promise<void>;
  remove(ids: string[]): Promise<void>;
  search(query: string, signal: AbortSignal): Promise<SessionSearchResult[]>;
  export(ids: string[], signal: AbortSignal): Promise<Blob>;
}

declare module '@mini-harness/cordis' {
  interface Context {
    miniSessions: ClientSessions;
    miniSelection: SelectionPort;
  }
  interface Events {
    'selection/changed'(): void;
  }
}
