import type { RunInfo, RunSummary } from '@mini-harness/runs/run-state';
import type { LiveRecord, RunHistory, ToolProgress } from '@mini-harness/runs/stream';
import type { QueueEntry } from '@mini-harness/sessions/queue';
import type { SessionRecord } from '@mini-harness/sessions/identity';

export interface SessionSummary extends SessionRecord {
  updatedAt: string;
  waitingForUser: boolean;
  run?: RunSummary;
}

export interface RunSnapshot extends RunHistory {
  run?: RunInfo;
  partial: string;
  tools: ToolProgress[];
  records: LiveRecord[];
  queue: QueueEntry[];
  logError?: string;
}
