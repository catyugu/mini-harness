import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { ViewMessage } from '@mini-harness/conversation/message';
import type { Attachment } from '@mini-harness/input/message';
import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import type { RevisionTarget } from '@mini-harness/conversation/api';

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

export type DraftAttachment = Readonly<Attachment> & { readonly key: string };

export interface ComposerDraft {
  readonly text: string;
  readonly attachments: readonly DraftAttachment[];
  readonly options: Readonly<ModelOptions>;
  readonly revision?: Readonly<RevisionTarget>;
  readonly loading: boolean;
  readonly hasInput: boolean;
  readonly awaitingAcceptance: boolean;
  readonly attachmentError?: unknown;
  readonly submissionError?: unknown;
}

export interface ComposerModel {
  getSnapshot(): Readonly<ComposerDraft>;
  subscribe(listener: () => void): () => void;
  insert(text: string): void;
  setText(text: string, start?: number, end?: number): void;
  cursor(): number;
  addFiles(files: readonly File[]): Promise<void>;
  removeAttachment(index: number): void;
  setOptions(options: ModelOptions): void;
  beginEdit(input: EditInput, signal: AbortSignal): Promise<void>;
  cancelEdit(): void;
  /** Submission and attachment failures are published on the originating draft. */
  send(): Promise<void>;
  isCommand(): boolean;
  completer(trigger: string): Completer | undefined;
  command(command: ComposerCommand): () => void;
  completion(trigger: string, complete: Completer): () => void;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    miniComposer: ComposerModel;
  }
  interface Events {
    'conversation/draft-options'(workspaceId: string, options: Record<string, unknown>): void;
    'conversation/created'(workspaceId: string, options: Readonly<Record<string, unknown>>): void;
    'composer/changed'(focus: boolean): void;
    'composer/completions-changed'(): void;
    'composer/focus'(): void;
  }
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.composer': { kind: 'list'; scope: 'session-maybe' };
    'conversation.composer-policy': { kind: 'single'; scope: 'session-maybe' };
    'conversation.composer-submit': {
      kind: 'single';
      scope: 'session-maybe';
      props: { disabled: boolean; label: string };
    };
    'conversation.composer-primary': { kind: 'single'; scope: 'session-maybe' };
    'conversation.composer-header': { kind: 'list'; scope: 'session-maybe' };
    'conversation.composer-footer': { kind: 'list'; scope: 'session-maybe' };
    'conversation.composer-view': {
      kind: 'chain';
      scope: 'session-maybe';
      props: { running: boolean; hasInput: boolean };
    };
    'conversation.hero.frame': { kind: 'hoc'; scope: 'session-maybe'; props: { hero: boolean } };
  }
}
