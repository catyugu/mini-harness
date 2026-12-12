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

export interface RecordViewProps {
  readonly record: LiveRecord;
  readonly sessionId: string;
  readonly signal: AbortSignal;
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.history': { kind: 'single'; scope: 'session' };
    'conversation.record': {
      kind: 'keyed';
      scope: 'session';
      props: Pick<RecordViewProps, 'record'>;
      metadata?: RecordPlacement;
    };
    'conversation.message-footer': {
      kind: 'list';
      scope: 'session';
      props: Omit<MessageFooterContext, 'signal' | 'sessionId'>;
    };
  }
}
