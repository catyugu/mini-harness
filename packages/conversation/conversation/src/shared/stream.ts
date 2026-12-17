import type { HistoryEntry } from './message.ts';
import type { LiveRecord } from '@mini-harness/sessions/display-record';
import type { Static } from 'typebox';
import { terminal } from '@mini-harness/tasks';
import type {
  InboxEntrySchema,
  SessionEventSchema,
  SessionSnapshotSchema,
  SessionSummarySchema,
  RunHistorySchema,
  RunInfoSchema,
  RunSummarySchema,
  RunTerminationSchema,
} from './wire.ts';

export type RunInfo = Static<typeof RunInfoSchema>;
export type RunTermination = Static<typeof RunTerminationSchema>;
export type RunSummary = Static<typeof RunSummarySchema>;

export const isRunning = (run?: Pick<RunInfo, 'state'>) => run !== undefined && !terminal(run.state);

export type RunHistoryEntry = HistoryEntry | RunTermination;

export const messageModes = ['steer', 'interrupt', 'queue'] as const;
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

export type { LiveRecord } from '@mini-harness/sessions/display-record';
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

export const recordIdentity = (record: LiveRecord) => JSON.stringify([record.instanceId, record.id]);
export const entryIdentity = (entry: RunHistoryEntry) =>
  entry.type === 'record' ? recordIdentity(entry) : entry.type + ':' + entry.id;

/** Apply history entries in commit order; a new presentation replaces the same owned record. */
export function mergeTimeline(timeline: Map<string, RunHistoryEntry>, entries: readonly RunHistoryEntry[]) {
  for (const entry of entries) {
    const key = entryIdentity(entry);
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

/** One disposable timeline per observer. Published arrays never participate in later writes. */
export function createSessionReducer(state: SessionSnapshot) {
  const timeline = mergeTimeline(new Map<string, RunHistoryEntry>(), state.timeline);
  return (event: SessionEvent): SessionSnapshot => {
    if (event.type === 'snapshot') {
      const { type: _type, ...snapshot } = event;
      timeline.clear();
      mergeTimeline(timeline, snapshot.timeline);
      return (state = snapshot);
    }
    if (event.epoch !== state.epoch || event.sequence !== state.sequence + 1)
      throw new Error('Conversation event sequence has a gap');
    const next = { ...state, ...applyActivity(state, event), sequence: event.sequence };
    if ('summary' in event) {
      next.summary = event.summary;
      if (event.run) next.run = event.run;
      else delete next.run;
    }
    if ('inputs' in event && event.inputs) next.inputs = event.inputs;
    if (event.type === 'run') {
      const termination = runTermination(event.run);
      if (timeline.delete('termination:' + event.run.id) || termination) {
        if (termination) mergeTimeline(timeline, [termination]);
        next.timeline = [...timeline.values()];
      }
    } else if (event.type === 'branch') {
      next.leafId = event.leafId;
      if (event.selection) next.selection = event.selection;
      if (event.entries.length) next.timeline = [...mergeTimeline(timeline, event.entries).values()];
    }
    return (state = next);
  };
}
