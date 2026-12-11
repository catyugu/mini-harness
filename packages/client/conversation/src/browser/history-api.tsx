import type { MarkdownFenceProps, MarkdownProps } from '@mini-harness/ui-markdown';
import type { InputMessage } from '@mini-harness/conversation/stream';
import type { StoredAttachment } from '@mini-harness/input/message';
import type { MessageContent } from '@mini-harness/conversation/message';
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

export interface RecordPlacement {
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
export interface HistoryNode {
  row: HistoryRow;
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
export interface TextContent {
  source: string;
  workspaceId: string | undefined;
}
export interface TextNode extends TextContent {
  path?: string;
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.chat.node': { kind: 'keyed'; scope: 'session'; props: HistoryNode };
    'conversation.chat.user.before': { kind: 'chain'; scope: 'session'; props: UserContent };
    'conversation.chat.user.images': { kind: 'single'; scope: 'session'; props: MessageImages };
    'conversation.chat.message.images': { kind: 'single'; scope: 'session'; props: MessageImages };
    'conversation.chat.commandview': { kind: 'keyed'; scope: 'session'; props: UserContent };
    'conversation.chat.reasoning.body': { kind: 'single'; scope: 'session'; props: RecordContext };
    'conversation.chat.text-interaction': { kind: 'keyed'; scope: 'session'; props: TextNode };
    'conversation.chat.markdown.fence': {
      kind: 'hoc';
      scope: 'session';
      props: Omit<MarkdownFenceProps, 'children'>;
    };
    'conversation.chat.aside': { kind: 'single'; scope: 'session'; props: HistoryNode };
    'conversation.user.text.node': { kind: 'keyed'; scope: 'session'; props: TextNode };
    'conversation.trajectory.images': {
      kind: 'single';
      scope: 'session';
      props: { content: MessageContent };
    };
    'conversation.chat.flow': { kind: 'single'; scope: 'session' };
    'conversation.record': {
      kind: 'keyed';
      scope: 'session';
      props: RecordContext;
      metadata: RecordPlacement;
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
      props: Omit<MessageFooterContext, 'signal' | 'scope'>;
    };
  }
  interface SlotFactoryMap {
    'conversation.chat.markdown': {
      scope: 'session';
      props: Omit<MarkdownProps, 'text' | 'Fence'> & { source: string };
    };
    'conversation.chat.user.content': { scope: 'session'; props: UserContent };
    'conversation.chat.reasoning.content': { scope: 'root'; props: RecordContext & { title: string } };
    'conversation.user.text': { scope: 'session'; props: TextContent };
    'conversation.images.content': {
      scope: 'root';
      props: {
        images: ({ kind: 'attachments' } & MessageImages) | { kind: 'inline'; content: MessageContent };
      };
    };
  }
}
