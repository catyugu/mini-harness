import type { QueueEntry } from '@mini-harness/conversation-execution/queue';
import type { RunSummary } from '@mini-harness/conversation-execution/run-state';
import type { RunProjection } from '@mini-harness/conversation-execution/stream';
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
