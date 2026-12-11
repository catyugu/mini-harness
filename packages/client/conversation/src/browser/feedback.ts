import type { ViewScope } from '@mini-harness/ui-slots/browser/api';

/** Capture the actual originating view before starting asynchronous work. */
export interface ConversationFeedbackTarget {
  readonly scope: ViewScope;
  readonly workspaceId: string | undefined;
}

declare module 'mini-harness/cordis' {
  interface Events {
    'conversation/feedback'(message: unknown, target: ConversationFeedbackTarget): void;
  }
}
