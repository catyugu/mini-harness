import type { QueueEntry, RunProjection, RunSummary } from '@mini-harness/conversation-execution/stream';
import type { SessionRecord } from '@mini-harness/sessions/identity';

export type SessionSummary = SessionRecord & {
  updatedAt: string;
  waitingForUser: boolean;
  logError: string | undefined;
  run: RunSummary | undefined;
};

export type RunSnapshot = RunProjection & {
  queue: QueueEntry[];
};
