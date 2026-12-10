import type { LiveRecord } from '@mini-harness/conversation-execution/stream';
import type { ViewMessage } from '@mini-harness/conversation-execution/message';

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

export interface RecordViewProps {
  readonly record: LiveRecord;
  readonly sessionId: string;
  readonly signal: AbortSignal;
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.history': { kind: 'single' };
    'conversation.record': { kind: 'keyed'; props: RecordViewProps };
    'conversation.message-footer': { kind: 'list'; props: MessageFooterContext };
  }
}
