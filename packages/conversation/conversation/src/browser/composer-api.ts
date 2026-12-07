import type { Attachment } from '@mini-harness/input/message';
import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import type { MessageMode, RunSubmission, RevisionTarget } from '@mini-harness/conversation-execution/api';

export interface ComposerCommand {
  name: string;
  description: string;
  group?: string;
  /** Additional prefixes that find this command in the palette. */
  aliases?: readonly string[];
  /** With no callback the palette inserts the command for the next message. */
  run?: () => void | Promise<void>;
}

export interface Suggestion {
  label: string;
  description?: string;
  group?: string;
  icon?: 'file' | 'folder' | 'folder-open';
  depth?: number;
  expanded?: boolean;
  run(complete?: boolean): void;
}
export interface Completion {
  query: string;
  signal: AbortSignal;
  show(entries: Suggestion[], emptyText?: string): void;
  replace(text: string): void;
}
export type Completer = (request: Completion) => void | Promise<void>;

export interface EditInput {
  title: string;
  text: string;
  images: Attachment[];
  attachments: Attachment[];
  revision: RevisionTarget;
}

export interface ComposerDraft {
  readonly text: string;
  readonly attachments: readonly Readonly<Attachment>[];
  readonly options: Readonly<ModelOptions>;
  readonly editTitle?: string;
  readonly loading: boolean;
  readonly awaitingAcceptance: boolean;
  readonly attachmentError?: string;
  readonly submissionError?: string;
}

export interface ComposerModel {
  draft(): ComposerDraft;
  subscribe(listener: (focus: boolean) => void, signal: AbortSignal): void;
  insert(text: string): void;
  setText(text: string, start?: number, end?: number): void;
  cursor(): number;
  addFiles(files: readonly File[]): Promise<void>;
  removeAttachment(index: number): void;
  setOptions(options: ModelOptions): void;
  beginEdit(input: EditInput): () => void;
  cancelEdit(): void;
  /** Submission and attachment failures are published on the originating draft. */
  send(): Promise<void>;
  retry(): Promise<void>;
  matchCommands(query: string): ComposerCommand[];
  completer(trigger: string): Completer | undefined;
  command(command: ComposerCommand): () => void;
  completion(trigger: string, complete: Completer): () => void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniComposer: ComposerModel;
  }
  interface Events {
    'conversation/initialize'(workspaceId: string, sessionId: string): void | Promise<void>;
    /** Select a delivery policy without modifying the input. */
    'composer/delivery'(): MessageMode | undefined;
    /** Return a reason to reject input before it is submitted. */
    'composer/before-send'(input: Readonly<RunSubmission>): string | undefined;
    'composer/delivery-changed'(): void;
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
