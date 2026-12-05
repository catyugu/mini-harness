import type { RunSummary } from '@mini-harness/runs/run-state';
import type { QueueEntry, RunProjection } from '@mini-harness/runs/stream';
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
