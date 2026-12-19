import { terminal } from '@mini-harness/tasks';
import { messageModes } from './modes.ts';
export { messageModes };
import type {
  HistoryEntrySchema,
  InboxEntrySchema,
  RunHistorySchema,
  RunInfoSchema,
  RunSummarySchema,
  RunTerminationSchema,
  SessionDeltaSchema,
  SessionSnapshotSchema,
  SessionSummarySchema,
} from './shared.ts';
export { assistantTextParts, deliveredAnswer, isViewMessage } from './message.ts';
import type { LiveRecord } from '@mini-harness/record-presentation';
import type { Static } from 'typebox';

export type HistoryEntry = Static<typeof HistoryEntrySchema>;
export type ViewMessage = Extract<HistoryEntry, { type: 'message' }>;
export type RunInfo = Static<typeof RunInfoSchema>;
export type RunTermination = Static<typeof RunTerminationSchema>;
export type RunSummary = Static<typeof RunSummarySchema>;

export const isRunning = (run?: Pick<RunInfo, 'state'>) => run !== undefined && !terminal(run.state);

export type RunHistoryEntry = HistoryEntry | RunTermination;

export type MessageMode = (typeof messageModes)[number];
export const defaultMessageMode: MessageMode = 'interrupt';

export type InboxEntry = Static<typeof InboxEntrySchema>;
export type RunHistory = Static<typeof RunHistorySchema>;
export type SessionSummary = Static<typeof SessionSummarySchema>;
export type SessionSnapshot = Static<typeof SessionSnapshotSchema>;
export type SessionActivity = Pick<SessionSnapshot, 'partial' | 'records'>;
/** Session versions order durable commits and transient changes in one sequence. */
export type SessionDelta = Static<typeof SessionDeltaSchema>;
type Unsequenced<E> = E extends { sequence: number } ? Omit<E, 'sequence' | 'epoch'> : never;
export type StreamEvent = Unsequenced<SessionDelta>;
export type AssistantStreamEvent = Extract<StreamEvent, { type: 'assistant-start' | 'delta' }>;

/** Volatile presentation updates. Only the producer interprets its data and channel names. */
type RecordUpdate = Extract<StreamEvent, { type: 'record-update' }>;

/** Shared by the live snapshot owner and its browser replica. Upserts preserve record order. */
function updateRecords(records: readonly LiveRecord[], event: RecordUpdate): LiveRecord[] {
  if (event.operation === 'remove') return records.filter((record) => record.id !== event.id);
  const id = event.operation === 'set' ? event.record.id : event.id;
  const index = records.findIndex((record) => record.id === id);
  const next = [...records];
  if (event.operation === 'set') {
    const streams = records[index]?.streams;
    next[index < 0 ? next.length : index] = streams ? { ...event.record, streams } : event.record;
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

const indexCommit = (entries: readonly HistoryEntry[]) => mergeTimeline(new Map(), entries);

function commitActivity(
  { partial, records }: SessionActivity,
  entries: readonly HistoryEntry[],
  committed: ReadonlyMap<string, RunHistoryEntry>,
): SessionActivity {
  const only = entries.length === 1 ? entries[0] : undefined;
  if (records.length && only?.type === 'record')
    records = records.filter((record) => record.id !== only.id || record.instanceId !== only.instanceId);
  else if (records.length && entries.some((entry) => entry.type === 'record'))
    records = records.filter((record) => !committed.has(timelineKey(record)));
  if (partial && entries.some((entry) => entry.type === 'message' && entry.role === 'assistant'))
    partial = '';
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
      return commitActivity({ partial, records }, event.entries, indexCommit(event.entries));
    default:
      return { partial, records };
  }
}

const timelineKey = (entry: RunHistoryEntry) =>
  entry.type === 'record'
    ? 'record:' + entry.instanceId.length + ':' + entry.instanceId + entry.id
    : entry.type + ':' + entry.id;

/** Apply history entries in commit order; a new presentation replaces the same owned record. */
export function mergeTimeline(timeline: Map<string, RunHistoryEntry>, entries: readonly RunHistoryEntry[]) {
  for (const entry of entries) {
    const key = timelineKey(entry);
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
export function applySessionEvent(state: SessionSnapshot, event: SessionDelta): SessionSnapshot {
  if (event.type === 'snapshot') {
    const { type: _type, ...snapshot } = event;
    return snapshot;
  }
  if (event.epoch !== state.epoch || event.sequence !== state.sequence + 1)
    throw new Error('Conversation event sequence has a gap');
  const next: SessionSnapshot = { ...state, sequence: event.sequence };
  if ('summary' in event) {
    next.summary = event.summary;
    if (event.run) next.run = event.run;
    else delete next.run;
  }
  switch (event.type) {
    case 'inputs':
      next.inputs = event.inputs;
      break;
    case 'run': {
      next.timeline = state.timeline.filter(
        (entry) => entry.type !== 'termination' || entry.id !== event.run.id,
      );
      const termination = runTermination(event.run);
      if (termination) next.timeline.push(termination);
      break;
    }
    case 'branch': {
      const committed = indexCommit(event.entries);
      if (committed.size)
        next.timeline = [
          ...state.timeline.filter((entry) => !committed.has(timelineKey(entry))),
          ...committed.values(),
        ];
      next.leafId = event.leafId;
      if (event.inputs !== undefined) next.inputs = event.inputs;
      if (event.selection) next.selection = event.selection;
      return Object.assign(next, commitActivity(state, event.entries, committed));
    }
  }
  return Object.assign(next, applyActivity(state, event));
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
