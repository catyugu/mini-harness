import type { HistoryEntry } from './message.ts';
import type { TaskState } from '@mini-harness/tasks/api';
import type { MessageOrigin } from '@mini-harness/input/message';
import type { LiveRecord, RecordPublisher } from '@mini-harness/sessions/display-record';
import type { ModelChoice, ResolvedModelOptions, ThinkingLevel } from '@mini-harness/llm/vocabulary';

export type RunRecord = {
  inputEntryId: string | null;
  answerEntryId: string | undefined;
  sequence: number;
  id: string;
  sessionId: string;
  state: TaskState;
  createdAt: string;
  startedAt: string | undefined;
  finishedAt: string | undefined;
  error: string | undefined;
};

export type RunInfo = RunRecord & {
  /** The latest failed Run has input available for explicit resubmission. */
  retryable: true | undefined;
};

export type RunTermination = {
  type: 'termination';
  id: string;
  state: 'failed' | 'cancelled' | 'interrupted';
  createdAt: string;
  finishedAt: string | undefined;
  error: string | undefined;
};

export type RunSummary = Pick<RunInfo, 'id' | 'state' | 'createdAt' | 'finishedAt' | 'error'>;

export const isRunning = (run?: Pick<RunInfo, 'state'>) =>
  run?.state === 'queued' || run?.state === 'running' || run?.state === 'waiting';

export type RunHistoryEntry = HistoryEntry | RunTermination;

export const messageModes = ['steer', 'interrupt', 'queue'] as const;
export type MessageMode = (typeof messageModes)[number];
export const defaultMessageMode: MessageMode = 'interrupt';

export type QueueEntry = {
  id: string;
  mode: MessageMode;
  summary: string;
  origin: MessageOrigin;
} & ({ state: 'pending'; reason: undefined } | { state: 'failed'; reason: string });

export type RunHistory = {
  model: ModelChoice | null;
  thinkingLevel: ThinkingLevel | null;
  leafId: string | null;
  timeline: RunHistoryEntry[];
};

export type RunActivity = {
  partial: string;
  records: readonly Readonly<LiveRecord>[];
};

export type RunProjection = RunHistory &
  RunActivity & {
    run: RunInfo | undefined;
  };

export type StreamEvent =
  | RunStreamEvent
  | { type: 'run'; run: RunInfo }
  | BranchCommit
  | (RunProjection & { type: 'snapshot'; run: RunInfo });

type BranchCommit = {
  type: 'branch';
  leafId: string;
  entries: HistoryEntry[];
  selection: ResolvedModelOptions | undefined;
  forked: boolean;
};

export type RunEvent = StreamEvent & { sequence: number };

export type AssistantStreamEvent = { type: 'assistant-start' } | { type: 'delta'; text: string };
export type RunStreamEvent = RecordUpdate | AssistantStreamEvent;

export type { LiveRecord } from '@mini-harness/sessions/display-record';
/** Volatile presentation updates. Only the producer interprets its data and channel names. */
type RecordUpdate =
  | { type: 'record-update'; operation: 'set'; record: LiveRecord }
  | { type: 'record-update'; operation: 'append'; id: string; channel: string; text: string }
  | { type: 'record-update'; operation: 'remove'; id: string };

/** Shared by the live snapshot owner and its browser replica. Upserts preserve record order. */
function updateRecords(records: readonly LiveRecord[], event: RecordUpdate): LiveRecord[] {
  const id = event.operation === 'set' ? event.record.id : event.id;
  const index = records.findIndex((record) => record.id === id);
  if (event.operation === 'remove') return records.filter((record) => record.id !== id);
  const next = [...records];
  if (event.operation === 'set') {
    const streams = next[index]?.streams;
    next.splice(
      index < 0 ? next.length : index,
      index < 0 ? 0 : 1,
      streams ? { ...event.record, streams } : event.record,
    );
  } else {
    if (index < 0) throw new Error('Record has not been opened: ' + id);
    const record = next[index];
    const streams = record.streams ?? {};
    next[index] = {
      ...record,
      streams: {
        ...streams,
        [event.channel]: (
          (Object.hasOwn(streams, event.channel) ? streams[event.channel] : '') + event.text
        ).slice(-1048576),
      },
    };
  }
  return next;
}

function commitActivity({ partial, records }: RunActivity, entries: readonly HistoryEntry[]): RunActivity {
  for (const entry of entries) {
    if (entry.type === 'record') records = records.filter(({ id }) => id !== entry.id);
    else if (entry.role === 'assistant') partial = '';
  }
  return { partial, records };
}

export function applyActivity(activity: RunActivity, event: StreamEvent): RunActivity {
  switch (event.type) {
    case 'assistant-start':
      return { ...activity, partial: '' };
    case 'delta':
      return { ...activity, partial: activity.partial + event.text };
    case 'record-update':
      return { ...activity, records: updateRecords(activity.records, event) };
    case 'branch':
      return commitActivity(activity, event.entries);
    default:
      return activity;
  }
}

/** Bind a live record producer to a conversation replay. */
export function recordPublisher(emit: (event: RecordUpdate) => void): RecordPublisher {
  return {
    set: (record) => emit({ type: 'record-update', operation: 'set', record }),
    append: (id, channel, text) => emit({ type: 'record-update', operation: 'append', id, channel, text }),
    remove: (id) => emit({ type: 'record-update', operation: 'remove', id }),
  };
}
