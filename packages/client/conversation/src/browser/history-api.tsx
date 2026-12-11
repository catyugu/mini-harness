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

export interface MessageFooterContext {
  readonly signal: AbortSignal;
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

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.chat.flow': { kind: 'single'; scope: 'session' };
    'conversation.record': { kind: 'keyed'; scope: 'session'; props: RecordContext; metadata: RecordPlacement };
    'conversation.chat.user-actions': { kind: 'list'; scope: 'session'; props: Omit<MessageFooterContext, 'signal'> };
    'conversation.chat.assistant-actions': { kind: 'list'; scope: 'session'; props: Omit<MessageFooterContext, 'signal'> };
    'conversation.chat.turnTail': { kind: 'list'; scope: 'session'; props: Omit<MessageFooterContext, 'signal'> };
  }
}
