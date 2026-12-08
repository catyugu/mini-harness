import type { ViewMessage } from '@mini-harness/conversation-execution/message';
import type { Attachment } from '@mini-harness/input/message';
import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import type { MessageMode, RunSubmission } from '@mini-harness/conversation-execution/api';

export interface ComposerCommand {
  name: string;
  description: string;
  group?: string;
  /** Additional prefixes that find this command in the palette. */
  aliases?: readonly string[];
  /** With no callback the palette inserts the command for the next message. */
  run?: () => void | Promise<void>;
}

export type Suggestion = {
  label: string;
  description?: string;
  group?: string;
  id: string;
  run(action: 'choose' | 'complete'): void;
} & (
  | { kind: 'command' }
  | { kind: 'file' | 'directory-reference'; depth: number }
  | { kind: 'folder'; depth: number; expanded: boolean }
);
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
  text: string;
  expectedLeafId: string | null;
}

export type DraftAttachment = Readonly<Attachment> & { readonly key: number };

export interface ComposerDraft {
  readonly id: number;
  readonly text: string;
  readonly attachments: readonly DraftAttachment[];
  readonly options: Readonly<ModelOptions>;
  readonly revision:
    | {
        readonly expectedLeafId: string | null;
        readonly missingAttachments: readonly string[];
      }
    | undefined;
  readonly loading: boolean;
  readonly awaitingAcceptance: boolean;
  readonly attachmentError: string;
  readonly submissionError: string;
}

export interface ComposerModel {
  draft(): ComposerDraft;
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
  retry(): Promise<void>;
  isCommand(): boolean;
  completer(trigger: string): Completer | undefined;
  command(command: ComposerCommand): () => void;
  completion(trigger: string, complete: Completer): () => void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniComposer: ComposerModel;
  }
  interface Events {
    'conversation/draft-options'(workspaceId: string, options: Record<string, unknown>): void;
    'conversation/created'(workspaceId: string, options: Readonly<Record<string, unknown>>): void;
    /** Select a delivery policy without modifying the input. */
    'composer/delivery'(): MessageMode | undefined;
    /** Return a reason to reject input before it is submitted. */
    'composer/before-send'(input: Readonly<RunSubmission>): string | undefined;
    'composer/delivery-changed'(): void;
    'composer/changed'(): void;
    'composer/completions-changed'(): void;
    'composer/focus'(): void;
  }
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.composer': { kind: 'list' };
    'conversation.composer-policy': { kind: 'single' };
    'conversation.composer-delivery': { kind: 'single' };
    'conversation.composer-submit': { kind: 'single' };
    'conversation.composer-primary': { kind: 'single' };
    'conversation.composer-header': { kind: 'list' };
    'conversation.composer-footer': { kind: 'list' };
    'conversation.composer-view': { kind: 'single' };
  }
}
