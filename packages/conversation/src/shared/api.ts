import type { QueueEntry, RunProjection, RunSummary } from '@mini-harness/conversation-execution/stream';
import type { SessionRecord } from '@mini-harness/sessions/identity';

export interface SessionSummary extends SessionRecord {
  updatedAt: string;
  waitingForUser: boolean;
  logError?: string;
  run?: RunSummary;
}

export interface RunSnapshot extends RunProjection {
  queue: QueueEntry[];
}

declare module 'mini-harness/cordis' {
  interface Events {
    'conversation/waiting-for-user'(sessionId: string): true | void;
  }
}
