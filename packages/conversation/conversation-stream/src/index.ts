import { terminal } from '@mini-harness/tasks';
import { messageModes } from './modes.ts';
export { messageModes };
import type {
  InboxEntrySchema,
  RunHistorySchema,
  RunInfoSchema,
  RunSummarySchema,
  RunTerminationSchema,
  SessionEventSchema,
  SessionSnapshotSchema,
  SessionSummarySchema,
} from './shared.ts';
import type { HistoryEntry } from '@mini-harness/transcript-view';
import type { LiveRecord } from '@mini-harness/record-presentation';
import type { Static } from 'typebox';

export type RunInfo = Static<typeof RunInfoSchema>;
export type RunTermination = Static<typeof RunTerminationSchema>;
export type RunSummary = Static<typeof RunSummarySchema>;

export const isRunning = (run?: Pick<RunInfo, 'state'>) => run !== undefined && !terminal(run.state);

export type RunHistoryEntry = HistoryEntry | RunTermination;

export type MessageMode = (typeof messageModes)[number];
export const defaultMessageMode: MessageMode = 'interrupt';

export type InboxEntry = Static<typeof InboxEntrySchema>;
export type RunHistory = Omit<Static<typeof RunHistorySchema>, 'timeline'> & {
  timeline: RunHistoryEntry[];
};

export interface SessionActivity {
  partial: string;
  records: readonly Readonly<LiveRecord>[];
}

export type SessionSummary = Static<typeof SessionSummarySchema>;
export type SessionSnapshot = Omit<
  Static<typeof SessionSnapshotSchema>,
  keyof RunHistory | keyof SessionActivity
> &
  RunHistory &
  SessionActivity;

type WireEvent = Static<typeof SessionEventSchema>;
/** Session versions order durable commits and transient changes in one sequence. */
export type SessionEvent =
  | Exclude<WireEvent, { type: 'branch' | 'snapshot' }>
  | (Omit<Extract<WireEvent, { type: 'branch' }>, 'entries'> & { entries: HistoryEntry[] })
  | (SessionSnapshot & { type: 'snapshot' });
type Unsequenced<E> = E extends { sequence: number } ? Omit<E, 'sequence' | 'epoch'> : never;
export type StreamEvent = Unsequenced<SessionEvent>;
export type AssistantStreamEvent = Extract<StreamEvent, { type: 'assistant-start' | 'delta' }>;

/** Volatile presentation updates. Only the producer interprets its data and channel names. */
type RecordUpdate = Extract<StreamEvent, { type: 'record-update' }>;

/** Shared by the live snapshot owner and its browser replica. Upserts preserve record order. */
function updateRecords(records: readonly LiveRecord[], event: RecordUpdate): LiveRecord[] {
  const id = event.operation === 'set' ? event.record.id : event.id;
  const index = records.findIndex((record) => record.id === id);
  if (event.operation === 'remove') return records.filter((record) => record.id !== id);
  const next = [...records];
  if (event.operation === 'set') {
    const previous = next[index];
    const streams = previous?.streams;
    next.splice(
      index < 0 ? next.length : index,
      index < 0 ? 0 : 1,
      streams ? { ...event.record, streams } : event.record,
    );
  } else {
    const record = next[index];
    if (!record) throw new Error('Record has not been opened: ' + id);
    const streams = record.streams ?? {};
    next[index] = {
      ...record,
      streams: {
        ...streams,
        [event.channel]: (
          (Object.hasOwn(streams, event.channel) ? (streams[event.channel] ?? '') : '') + event.text
        ).slice(-1048576),
      },
    };
  }
  return next;
}

function commitActivity(
  { partial, records }: SessionActivity,
  entries: readonly HistoryEntry[],
): SessionActivity {
  for (const entry of entries) {
    if (entry.type === 'record')
      records = records.filter(({ id, instanceId }) => id !== entry.id || instanceId !== entry.instanceId);
    else if (entry.type === 'message' && entry.role === 'assistant') partial = '';
  }
  return { partial, records };
}

export function applyActivity({ partial, records }: SessionActivity, event: StreamEvent): SessionActivity {
  switch (event.type) {
    case 'snapshot':
      return { partial: event.partial, records: event.records };
    case 'summary':
    case 'run':
      return event.summary.task ? { partial, records } : { partial: '', records: [] };
    case 'assistant-start':
      return { partial: '', records };
    case 'delta':
      return { partial: partial + event.text, records };
    case 'record-update':
      return { partial, records: updateRecords(records, event) };
    case 'branch':
      return commitActivity({ partial, records }, event.entries);
    default:
      return { partial, records };
  }
}

/** Apply history entries in commit order; a new presentation replaces the same owned record. */
export function mergeTimeline(timeline: Map<string, RunHistoryEntry>, entries: readonly RunHistoryEntry[]) {
  for (const entry of entries) {
    const key =
      entry.type === 'record' ? JSON.stringify([entry.instanceId, entry.id]) : entry.type + ':' + entry.id;
    timeline.delete(key);
    timeline.set(key, entry);
  }
  return timeline;
}

/** Keep durable history and incremental mirrors on the same termination contract. */
export function runTermination(run: RunInfo): RunTermination | undefined {
  const { id, state, createdAt, finishedAt, error, cancellationReason } = run;
  if (state !== 'failed' && state !== 'cancelled' && state !== 'interrupted') return;
  return {
    type: 'termination',
    id,
    state,
    createdAt,
    ...(finishedAt === undefined ? {} : { finishedAt }),
    ...(error === undefined ? {} : { error }),
    ...(cancellationReason === undefined ? {} : { cancellationReason }),
  };
}

/** The protocol reducer is shared by every Session mirror; it makes no feature decisions. */
export function applySessionEvent(state: SessionSnapshot, event: SessionEvent): SessionSnapshot {
  if (event.type === 'snapshot') {
    const { type: _type, ...snapshot } = event;
    return snapshot;
  }
  if (event.epoch !== state.epoch || event.sequence !== state.sequence + 1)
    throw new Error('Conversation event sequence has a gap');
  const { run: _run, ...withoutRun } = state;
  const next: SessionSnapshot = {
    ...('summary' in event
      ? { ...withoutRun, summary: event.summary, ...(event.run ? { run: event.run } : {}) }
      : state),
    sequence: event.sequence,
    epoch: event.epoch,
    ...applyActivity(state, event),
  };
  switch (event.type) {
    case 'inputs':
      return { ...next, inputs: event.inputs };
    case 'run': {
      const run = event.run;
      const timeline = state.timeline.filter((entry) => entry.type !== 'termination' || entry.id !== run.id);
      const termination = runTermination(run);
      if (termination) timeline.push(termination);
      return { ...next, timeline };
    }
    case 'branch': {
      return {
        ...next,
        leafId: event.leafId,
        timeline: [
          ...mergeTimeline(new Map<string, RunHistoryEntry>(), [
            ...state.timeline,
            ...event.entries,
          ]).values(),
        ],
        ...(event.inputs === undefined ? {} : { inputs: event.inputs }),
        ...(event.selection ? { selection: event.selection } : {}),
      };
    }
    default:
      return next;
  }
}

export function terminalResult(run?: Pick<RunInfo, 'id' | 'state'>): string | undefined {
  return run && (run.state === 'completed' || run.state === 'failed' || run.state === 'interrupted')
    ? run.id
    : undefined;
}

export function hasPluginTask(data: Readonly<SessionSnapshot> | undefined) {
  const task = data?.summary.task;
  return Boolean(task && task.id !== data?.run?.id);
}
