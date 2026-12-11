import type { SlotViewProps, ViewScope } from '@mini-harness/ui-slots/browser/api';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { ViewMessage } from '@mini-harness/conversation/message';
import type { Attachment } from '@mini-harness/input/message';
import type { attachmentLimits } from '@mini-harness/input/attachment';
import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import type { RevisionTarget } from '@mini-harness/conversation/api';

export interface ComposerCommandContext {
  readonly composer: ComposerModel;
  readonly scope: ViewScope;
  readonly workspaceId: string | undefined;
  readonly signal: AbortSignal;
  /** The originating view's form. Plugins expose UI invokers as documented named form controls. */
  readonly source: HTMLFormElement;
}

export interface ComposerCommand {
  name: string;
  description: LocalizedText;
  group?: LocalizedText;
  /** Additional prefixes that find this command in the palette. */
  aliases?: readonly string[];
  /** With no callback the palette inserts the command for the next message. */
  run?(context: ComposerCommandContext): void | Promise<void>;
}

export interface Suggestion {
  label: string;
  description?: LocalizedText;
  group?: LocalizedText;
  file?: { path: string; kind?: 'file' | 'directory' | 'directory-open' };
  depth?: number;
  expanded?: boolean;
  run(complete?: boolean): void;
}
export interface Completion {
  scope: ViewScope;
  workspaceId: string | undefined;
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

export type DraftAttachment = Readonly<Attachment> & { readonly key: number };

export interface ComposerDraft {
  readonly text: string;
  readonly attachments: readonly DraftAttachment[];
  readonly options: Readonly<ModelOptions>;
  readonly revision?: Readonly<RevisionTarget>;
  readonly loading: boolean;
  readonly awaitingAcceptance: boolean;
  readonly attachmentError?: unknown;
  readonly submissionError?: unknown;
  readonly feedback?: unknown;
}

export interface ComposerModel {
  readonly identity: string;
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
  send(source?: HTMLFormElement): Promise<void>;
  isCommand(): boolean;
  completer(trigger: string, source: HTMLFormElement): Completer | undefined;
}

export interface ComposerService extends ComposerModel {
  command(command: ComposerCommand): () => void;
  completion(trigger: string, complete: Completer): () => void;
  forScope(scope: ViewScope, signal: AbortSignal, workspaceId?: string): ComposerModel;
}

export interface ComposerContext {
  workspaceId: string | undefined;
}
export interface ComposerBarContext extends ComposerContext {
  /** Lock message actions and model selection while retaining the resident editor. */
  disabled?: boolean | undefined;
  /** Refuse message input while keeping model selection available. */
  blocked?: { readonly reason: string } | undefined;
  onRequestWorkspace?: (() => void) | undefined;
}
export interface InputControlContext extends ComposerContext {
  locked: boolean;
}
/** Controlled presentation and intake over the originating Composer's sole draft. */
export interface ComposerAttachments extends InputControlContext {
  readonly attachments: readonly DraftAttachment[];
  readonly loading: boolean;
  readonly error: unknown;
  readonly limits: Readonly<typeof attachmentLimits>;
  /** Intake permission; count and byte limits are enforced by addFiles at admission. */
  readonly canAcceptDrop: boolean;
  addFiles(files: readonly File[]): Promise<void>;
  /** Stable draft key; delayed actions cannot remove a different attachment after reordering. */
  removeAttachment(key: DraftAttachment['key']): void;
}
export type ComposerViewProps = ComposerBarContext & SlotViewProps<'session-maybe'>;

declare module 'mini-harness/cordis' {
  interface Context {
    miniComposer: ComposerService;
  }
  interface Events {
    'conversation/draft-options'(workspaceId: string, options: Record<string, unknown>): void;
    'conversation/created'(workspaceId: string, options: Readonly<Record<string, unknown>>): void;
    'composer/changed'(focus: boolean, identity: string): void;
    'composer/completions-changed'(): void;
    'composer/focus'(): void;
  }
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotFactoryMap {
    'conversation.composer.input': { scope: 'session-maybe'; props: ComposerBarContext };
  }
  interface SlotMap {
    'conversation.composer': { kind: 'chain'; scope: 'session-maybe'; props: ComposerBarContext };
    'conversation.composer.bar': { kind: 'single'; scope: 'session-maybe'; props: ComposerBarContext };
    'conversation.composer.dock': { kind: 'list'; scope: 'session-maybe'; props: ComposerContext };
    'conversation.input.dock': { kind: 'list'; scope: 'session-maybe'; props: ComposerContext };
    'conversation.input.overlay': { kind: 'list'; scope: 'session-maybe'; props: ComposerContext };
    'conversation.input.left': { kind: 'list'; scope: 'session-maybe'; props: InputControlContext };
    'conversation.input.right': { kind: 'list'; scope: 'session-maybe'; props: InputControlContext };
    'conversation.input.activity': {
      kind: 'single';
      scope: 'session-maybe';
      props: InputControlContext & { onActiveChange(active: boolean): void };
    };
    'conversation.input.placeholder': { kind: 'chain'; scope: 'session-maybe'; props: ComposerContext };
    'conversation.input.attachments': { kind: 'single'; scope: 'session-maybe'; props: ComposerAttachments };
    'conversation.input.plan': { kind: 'single'; scope: 'session'; props: InputControlContext };
    'conversation.input.permission': { kind: 'single'; scope: 'session-maybe'; props: InputControlContext };
    'conversation.input.submit': {
      kind: 'single';
      scope: 'session-maybe';
      props: { disabled: boolean; label: string };
    };
  }
}
