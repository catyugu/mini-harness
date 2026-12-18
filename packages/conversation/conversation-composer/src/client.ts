import type { Context } from '@mini-harness/cordis';
import type { LocalizedText } from '@mini-harness/localized-text';
import type { ViewMessage } from '@mini-harness/conversation-stream';
import type { ModelOptions } from '@mini-harness/llm';
import type { RevisionTarget } from '@mini-harness/conversation-submission';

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

/** A plugin's unsubmitted option is scoped to the workspace. A receipt may clear only the value it sent. */
export function draftOption<T>(ctx: Context, key: string, changed: () => void) {
  const values = new Map<string, T>();
  ctx.on('conversation/draft-options', (workspace, options) => {
    const value = values.get(workspace);
    if (value !== undefined) options[key] = value;
  });
  ctx.on('conversation/created', (workspace, options) => {
    if (options[key] === values.get(workspace) && values.delete(workspace)) changed();
  });
  return {
    get: (workspace: string) => values.get(workspace),
    set(workspace: string, value: T | undefined) {
      if (value === undefined) values.delete(workspace);
      else values.set(workspace, value);
      changed();
    },
  };
}
