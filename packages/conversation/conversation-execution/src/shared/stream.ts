import type { HistoryEntry } from './message.ts';
import type { LiveRecord, RecordPublisher } from '@mini-harness/sessions/display-record';
import type { Static } from 'typebox';
import type {
  QueueEntrySchema,
  RunEventSchema,
  RunHistorySchema,
  RunInfoSchema,
  RunProjectionSchema,
  RunSummarySchema,
  RunTerminationSchema,
} from './wire.ts';

export type RunInfo = Static<typeof RunInfoSchema>;
export type RunTermination = Static<typeof RunTerminationSchema>;
export type RunSummary = Static<typeof RunSummarySchema>;

export const isRunning = (run?: Pick<RunInfo, 'state'>) =>
  run?.state === 'queued' || run?.state === 'running' || run?.state === 'waiting';

export type RunHistoryEntry = HistoryEntry | RunTermination;

export const messageModes = ['steer', 'interrupt', 'queue'] as const;
export type MessageMode = (typeof messageModes)[number];
export const defaultMessageMode: MessageMode = 'interrupt';

export type QueueEntry = Static<typeof QueueEntrySchema>;
export type RunHistory = Omit<Static<typeof RunHistorySchema>, 'timeline'> & {
  timeline: RunHistoryEntry[];
};

export interface RunActivity {
  partial: string;
  records: readonly Readonly<LiveRecord>[];
}

export type RunProjection = RunHistory & RunActivity & Pick<Static<typeof RunProjectionSchema>, 'run'>;

type WireEvent = Static<typeof RunEventSchema>;
/** The protocol owns fields; domain snapshots retain their readonly collections. */
export type RunEvent =
  | Exclude<WireEvent, { type: 'branch' | 'snapshot' }>
  | (Omit<Extract<WireEvent, { type: 'branch' }>, 'entries'> & { entries: HistoryEntry[] })
  | (Omit<Extract<WireEvent, { type: 'snapshot' }>, 'timeline' | 'records'> &
      Pick<RunProjection, 'timeline' | 'records'>);
type Unsequenced<E> = E extends { sequence: number } ? Omit<E, 'sequence'> : never;
export type StreamEvent = Unsequenced<RunEvent>;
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
    const streams = next[index]?.streams;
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

function commitActivity({ partial, records }: RunActivity, entries: readonly HistoryEntry[]): RunActivity {
  for (const entry of entries) {
    if (entry.type === 'record') records = records.filter(({ id }) => id !== entry.id);
    else if (entry.role === 'assistant') partial = '';
  }
  return { partial, records };
}

export function applyActivity({ partial, records }: RunActivity, event: StreamEvent): RunActivity {
  switch (event.type) {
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

/** Bind a live record producer to a conversation replay. */
export function recordPublisher(emit: (event: RecordUpdate) => void): RecordPublisher {
  return {
    set: (record) => emit({ type: 'record-update', operation: 'set', record }),
    append: (id, channel, text) => emit({ type: 'record-update', operation: 'append', id, channel, text }),
    remove: (id) => emit({ type: 'record-update', operation: 'remove', id }),
  };
}
