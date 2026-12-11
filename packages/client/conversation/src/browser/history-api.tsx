import type { MarkdownFenceProps, MarkdownProps } from '@mini-harness/ui-markdown';
import type { InputMessage } from '@mini-harness/conversation/stream';
import type { StoredAttachment } from '@mini-harness/input/message';
import type { HistoryRow } from './conversation/timeline.ts';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import type { LiveRecord } from '@mini-harness/conversation/stream';
import type { ViewMessage } from '@mini-harness/conversation/message';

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

export interface MessageFooterContext extends SlotViewProps<'session'> {
  readonly sessionId: string;
  readonly leafId: string | null;
  readonly target: MessageFooterTarget;
}

export interface TurnTailContext extends SlotViewProps<'session'> {
  readonly sessionId: string;
  readonly leafId: string | null;
  readonly turn: {
    readonly id: string;
    readonly runId: string | undefined;
    readonly messages: readonly Extract<ViewMessage, { role: 'assistant' }>[];
    readonly rawText: string;
  };
}

export type CommandExecution = { readonly id: string; readonly name: string } & (
  | { readonly phase: 'running' }
  | { readonly phase: 'done'; readonly outcome: 'completed' | 'failed' | 'cancelled' }
);
export interface RecordViewMetadata {
  /** Pure projection of facts supplied by the actual command producer. */
  command?(record: LiveRecord): CommandExecution | undefined;
  placement: 'turn' | 'standalone';
}

export interface RecordContext {
  readonly record: LiveRecord;
  readonly sessionId: string;
}
export interface RecordViewProps extends RecordContext, SlotViewProps<'session'> {}

export interface HistoryVisit {
  workspaceId: string | undefined;
  sessionId: string;
  leafId: string | null;
}
export interface HistoryNode<K extends HistoryRow['type'] = HistoryRow['type']> {
  row: Extract<HistoryRow, { type: K }>;
  visit: HistoryVisit;
  retryable: boolean;
}
export interface UserContent {
  message: Extract<ViewMessage, { role: 'user' }> | InputMessage;
  visit: HistoryVisit;
}
export interface MessageImages {
  files: readonly StoredAttachment[];
  visit: HistoryVisit;
}
/** The caller resolves this identity through its own authorized loader. */
export interface MessageImageReference {
  readonly id: string;
  readonly name?: string;
  readonly width?: number;
  readonly height?: number;
}
export type MessageImageSource =
  | { readonly attachment: MessageImageReference; readonly label?: string }
  | {
      readonly preview: {
        readonly url: string;
        readonly name?: string;
        readonly width?: number;
        readonly height?: number;
      };
    };
export type MessageImageLoader = ((image: MessageImageReference, signal: AbortSignal) => Promise<string>) & {
  peek?(image: MessageImageReference): string | undefined;
};
export interface MessageImageLabels {
  image: string;
  open: string;
  openNamed(name: string): string;
  loading: string;
  loadFailed: string;
  lightbox: { dialog: string; close: string };
}
export type MessageImagesContent = {
  align: 'start' | 'end';
  compact?: boolean;
  thumbnail?: boolean;
  labels?: MessageImageLabels;
  /** A native preview owner can retain its original-image actions. Omission uses the gallery dialog. */
  openImage?(image: MessageImageSource): void;
} & (
  | { images: readonly Extract<MessageImageSource, { preview: object }>[]; loadImage?: MessageImageLoader }
  | { images: readonly MessageImageSource[]; loadImage: MessageImageLoader }
);
/** A record producer supplies its actual image content and keeps authorization and URLs. */
export interface RecordImages {
  record: LiveRecord;
  content: MessageImagesContent;
}
export interface TextContent {
  source: string;
  workspaceId: string | undefined;
  /** Controlled nodes bypass matching. Invalid ranges fall back to the original source. */
  nodes?: readonly UserTextNode[];
  interactive?: boolean;
  ellipsis?: boolean;
}
/** Business plugins augment this map; payloads remain data, never components or services. */
export interface UserTextDataMap {
  text: { text: string };
  file: { path: string };
}
type JsonPayload<T> = T extends (...args: never[]) => unknown
  ? never
  : T extends string | number | boolean | null
    ? T
    : T extends readonly unknown[]
      ? { readonly [K in keyof T]: JsonPayload<T[K]> }
      : T extends object
        ? { readonly [K in keyof T]: JsonPayload<T[K]> }
        : never;
export type UserTextNode<K extends keyof UserTextDataMap = keyof UserTextDataMap> = {
  [Id in K]: {
    readonly id: Id;
    /** UTF-16 source offsets, start inclusive and end exclusive. */
    readonly start: number;
    readonly end: number;
    readonly data: JsonPayload<UserTextDataMap[Id]>;
  };
}[K];
export interface UserTextNodeContext {
  readonly raw: string;
  readonly workspaceId: string | undefined;
  readonly interactive: boolean;
}
export interface UserTextRule {
  /** Pure synchronous matcher. Return the next own-kind node at or after from. */
  match?(source: string, from: number): UserTextNode | undefined;
}
export interface TextInteractionRequest {
  readonly sessionId: string;
  readonly trigger: 'selection' | 'contextmenu';
  readonly hasSelection: boolean;
  readText(): string | null;
  /** Only effective during synchronous admission of this browser event. */
  preventDefault(): void;
  /** Claim this gesture for the calling entry's surface, synchronously. */
  open(): void;
}
export interface TextInteractionSurface {
  readonly trigger: TextInteractionRequest['trigger'];
  dismiss(): void;
  readText(): string | null;
  clearSelection(): void;
}
export interface ReasoningContent extends Pick<MarkdownProps, 'labels'> {
  source: string;
  running: boolean;
}
export interface ReasoningBody extends ReasoningContent {
  rawSource: string;
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.chat.node': {
      kind: 'keyed';
      scope: 'session';
      props: Omit<HistoryNode, 'row'>;
      keyProps: { [K in HistoryRow['type']]: Pick<HistoryNode<K>, 'row'> };
    };
    'conversation.chat.user.before': {
      kind: 'chain';
      scope: 'session';
      props: { message: Extract<ViewMessage, { role: 'user' }>; visit: HistoryVisit };
    };
    'conversation.chat.user.images': { kind: 'single'; scope: 'session'; props: MessageImages };
    'conversation.chat.message.images': { kind: 'single'; scope: 'session'; props: RecordImages };
    'conversation.chat.commandview': {
      kind: 'keyed';
      scope: 'session';
      props: RecordContext & { command: CommandExecution };
    };
    'conversation.chat.reasoning.body': { kind: 'single'; scope: 'session'; props: ReasoningBody };
    'conversation.chat.text-interaction': {
      kind: 'keyed';
      scope: 'session';
      props: TextInteractionSurface;
      metadata: { onInteraction(request: TextInteractionRequest): void };
    };
    'conversation.chat.markdown.fence': {
      kind: 'hoc';
      scope: 'session';
      props: Omit<MarkdownFenceProps, 'children'>;
    };
    'conversation.chat.aside': { kind: 'single'; scope: 'session' };
    'conversation.user.text.node': {
      kind: 'keyed';
      scope: 'session';
      props: UserTextNodeContext;
      keyProps: { [K in keyof UserTextDataMap]: UserTextNode<K> };
      metadata: UserTextRule;
    };
    'conversation.trajectory.images': {
      kind: 'single';
      scope: 'session';
      props: RecordImages;
    };
    'conversation.chat.flow': { kind: 'single'; scope: 'session' };
    'conversation.record': {
      kind: 'keyed';
      scope: 'session';
      props: RecordContext;
      metadata: RecordViewMetadata;
    };
    'conversation.chat.user-actions': {
      kind: 'list';
      scope: 'session';
      props: Omit<MessageFooterContext, 'signal' | 'scope'>;
    };
    'conversation.chat.assistant-actions': {
      kind: 'list';
      scope: 'session';
      props: Omit<MessageFooterContext, 'signal' | 'scope'>;
    };
    'conversation.chat.turnTail': {
      kind: 'list';
      scope: 'session';
      props: Omit<TurnTailContext, 'signal' | 'scope'>;
    };
  }
  interface SlotFactoryMap {
    'conversation.chat.markdown': {
      scope: 'session';
      props: Omit<MarkdownProps, 'text' | 'Fence'> & { source: string };
    };
    'conversation.chat.user.content': { scope: 'session'; props: UserContent };
    'conversation.chat.reasoning.content': { scope: 'root'; props: ReasoningContent };
    'conversation.user.text': { scope: 'session'; props: TextContent };
    'conversation.record.images': {
      scope: 'session';
      props: RecordImages & { context: 'message' | 'trajectory' };
    };
    'conversation.images.content': {
      scope: 'root';
      props: MessageImagesContent;
    };
  }
}
