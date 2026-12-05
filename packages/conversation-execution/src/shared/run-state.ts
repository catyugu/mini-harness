import type { TaskState } from '@mini-harness/tasks/api';
import type { HistoryEntry } from './message.ts';

export interface RunInfo {
  inputEntryId: string | null;
  answerEntryId?: string;
  sequence: number;
  id: string;
  sessionId: string;
  state: TaskState;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
}

export interface RunTermination {
  type: 'termination';
  id: string;
  state: 'failed' | 'cancelled' | 'interrupted';
  createdAt: string;
  finishedAt?: string;
  error?: string;
}

export type RunSummary = Pick<RunInfo, 'id' | 'state' | 'createdAt' | 'finishedAt' | 'error'>;

export const isRunning = (run?: Pick<RunInfo, 'state'>) =>
  run?.state === 'queued' || run?.state === 'running' || run?.state === 'waiting';

export type RunHistoryEntry = HistoryEntry | RunTermination;
