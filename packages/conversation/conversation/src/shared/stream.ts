import type { HistoryEntry } from './message.ts';
import type { LiveRecord } from '@mini-harness/sessions/display-record';
import type { Static } from 'typebox';
import { terminal } from '@mini-harness/tasks';
import type {
  QueueEntrySchema,
  SessionEventSchema,
  SessionSnapshotSchema,
  InputMessageSchema,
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

export type QueueEntry = Static<typeof QueueEntrySchema>;
export type RunHistory = Omit<Static<typeof RunHistorySchema>, 'timeline'> & {
  timeline: RunHistoryEntry[];
};

export interface SessionActivity {
  partial: string;
  records: readonly Readonly<LiveRecord>[];
}

export type InputMessage = Omit<Static<typeof InputMessageSchema>, 'attachments'> & {
  attachments: readonly import('@mini-harness/input').StoredAttachment[];
};
export type SessionSummary = Static<typeof SessionSummarySchema>;
export type SessionSnapshot = Omit<Static<typeof SessionSnapshotSchema>, 'timeline' | 'records'> & {
  timeline: (RunHistoryEntry | InputMessage)[];
  records: readonly Readonly<LiveRecord>[];
};

type WireEvent = Static<typeof SessionEventSchema>;
/** Session versions order durable commits and transient changes in one sequence. */
export type SessionEvent =
  | Exclude<WireEvent, { type: 'branch' | 'snapshot' | 'inputs' }>
  | (Omit<Extract<WireEvent, { type: 'branch' }>, 'entries'> & { entries: HistoryEntry[] })
  | (Omit<Extract<WireEvent, { type: 'snapshot' }>, 'timeline' | 'records'> &
      Pick<SessionSnapshot, 'timeline' | 'records'>)
  | (Omit<Extract<WireEvent, { type: 'inputs' }>, 'inputs'> & { inputs: InputMessage[] });
type Unsequenced<E> = E extends { sequence: number } ? Omit<E, 'sequence' | 'epoch'> : never;
export type StreamEvent = Unsequenced<SessionEvent>;
export type AssistantStreamEvent = Extract<StreamEvent, { type: 'assistant-start' | 'delta' }>;
export type RunStreamEvent = RecordUpdate | AssistantStreamEvent;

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
    if (
      previous &&
      (previous.plugin !== event.record.plugin || previous.instanceId !== event.record.instanceId)
    )
      throw new Error('Record identity belongs to another producer: ' + id);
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
      records = records.filter(
        ({ id, plugin, instanceId }) =>
          id !== entry.id || plugin !== entry.plugin || instanceId !== entry.instanceId,
      );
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
export function mergeTimeline<T extends RunHistoryEntry | InputMessage>(
  timeline: Map<string, T>,
  entries: readonly T[],
) {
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
  const version = { sequence: event.sequence, epoch: event.epoch };
  const { run: _run, ...withoutRun } = state;
  let metadata = state;
  if ('summary' in event) {
    metadata = { ...withoutRun, summary: event.summary };
    if (event.run) metadata.run = event.run;
  }
  switch (event.type) {
    case 'summary':
      return { ...metadata, ...version, ...applyActivity(state, event) };
    case 'inputs':
      return {
        ...metadata,
        ...version,
        queue: event.queue,
        timeline: [...state.timeline.filter((entry) => entry.type !== 'input'), ...event.inputs],
      };
    case 'run': {
      const run = event.run;
      const inputs = state.timeline.filter((entry) => entry.type === 'input');
      const timeline = state.timeline.filter(
        (entry) => entry.type !== 'input' && (entry.type !== 'termination' || entry.id !== run.id),
      );
      const termination = runTermination(run);
      if (termination) timeline.push(termination);
      return {
        ...state,
        ...version,
        run,
        summary: event.summary,
        timeline: [...timeline, ...inputs],
        ...applyActivity(state, event),
      };
    }
    case 'branch': {
      const delivered = new Set(
        event.entries.flatMap((entry) =>
          entry.type === 'message' && entry.role === 'user' && entry.messageId ? [entry.messageId] : [],
        ),
      );
      const committed = state.timeline.filter((entry) => entry.type !== 'input');
      const inputs = state.timeline.filter((entry) => entry.type === 'input' && !delivered.has(entry.id));
      return {
        ...metadata,
        ...version,
        ...applyActivity(state, event),
        leafId: event.leafId,
        timeline: [
          ...mergeTimeline(new Map<string, RunHistoryEntry | InputMessage>(), [
            ...committed,
            ...event.entries,
            ...inputs,
          ]).values(),
        ],
        ...(event.selection ? { selection: event.selection } : {}),
      };
    }
    default:
      return { ...state, ...version, ...applyActivity(state, event) };
  }
}
