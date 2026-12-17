import { Type } from 'typebox';
import { activeTaskStates, taskStates } from '@mini-harness/tasks';
import { AssistantContentSchema, ResolvedModelOptionsSchema } from '@mini-harness/llm';
import { MessageOriginSchema } from '@mini-harness/input/shared';
import { SessionRecordSchema } from '@mini-harness/session-data';
export const messageModes = ['steer', 'interrupt', 'queue'] as const;

export const HistoryPositionSchema = Type.Union([Type.String(), Type.Null()]);
export const SubmissionTarget = Type.Union([
  Type.Object({ leafId: HistoryPositionSchema }, { additionalProperties: false }),
  Type.Object({ runId: Type.String({ minLength: 1 }) }, { additionalProperties: false }),
]);
const TaskStateSchema = Type.Enum(taskStates);
const taskIdentity = { id: Type.String(), createdAt: Type.String() };
const ActiveTaskSchema = Type.Object({
  ...taskIdentity,
  state: Type.Enum(activeTaskStates),
  cancellationRequested: Type.Boolean(),
});
export const RunInfoSchema = Type.Object({
  inputEntryId: HistoryPositionSchema,
  assistantEntryId: Type.Optional(Type.String()),
  ...taskIdentity,
  sessionId: Type.String(),
  state: TaskStateSchema,
  startedAt: Type.Optional(Type.String()),
  finishedAt: Type.Optional(Type.String()),
  error: Type.Optional(Type.String()),
  cancellationReason: Type.Optional(Type.Enum(['stop', 'interrupt'])),
  /** The latest failed or interrupted Run has input available for explicit resubmission. */
  retryable: Type.Optional(Type.Literal(true)),
});
export const RunSummarySchema = Type.Pick(RunInfoSchema, ['id', 'state', 'createdAt', 'finishedAt', 'error']);
export const RunTerminationSchema = Type.Object({
  ...RunSummarySchema.properties,
  type: Type.Literal('termination'),
  cancellationReason: RunInfoSchema.properties.cancellationReason,
  state: Type.Enum(['failed', 'cancelled', 'interrupted']),
});
export const DisplayRecordSchema = Type.Object({
  type: Type.Literal('record'),
  id: Type.String(),
  plugin: Type.String(),
  instanceId: Type.String(),
  kind: Type.String(),
  title: Type.String(),
  content: Type.Optional(Type.Unknown()),
});
export const LiveRecordSchema = Type.Object({
  ...DisplayRecordSchema.properties,
  activity: Type.Optional(
    Type.Union([Type.String(), Type.Object({ en: Type.String(), zh: Type.Optional(Type.String()) })]),
  ),
  streams: Type.Optional(Type.Record(Type.String(), Type.String())),
});
const message = {
  type: Type.Literal('message'),
  id: Type.String(),
  parentId: HistoryPositionSchema,
  timestamp: Type.Number(),
};
export const HistoryEntrySchema = Type.Union([
  Type.Object({
    ...message,
    role: Type.Literal('user'),
    runId: Type.String(),
    text: Type.String(),
    parts: Type.Record(Type.String(), Type.Unknown()),
    messageId: Type.Optional(Type.String()),
    origin: MessageOriginSchema,
  }),
  Type.Object({
    ...message,
    role: Type.Literal('assistant'),
    runId: Type.String(),
    content: AssistantContentSchema,
  }),
  Type.Object({ ...DisplayRecordSchema.properties, runId: Type.Optional(Type.String()) }),
  Type.Object({ type: Type.Literal('continuation'), id: Type.String(), runId: Type.String() }),
]);
export const MessageModeSchema = Type.Enum(messageModes);
const inboxEntry = {
  id: Type.String(),
  mode: MessageModeSchema,
  origin: MessageOriginSchema,
  timestamp: Type.Number(),
  text: Type.String(),
  parts: Type.Record(Type.String(), Type.Unknown()),
};
export const InboxEntrySchema = Type.Union([
  Type.Object({ ...inboxEntry, state: Type.Literal('pending') }),
  Type.Object({ ...inboxEntry, state: Type.Literal('failed'), reason: Type.String() }),
]);
export const RunHistorySchema = Type.Object({
  selection: Type.Optional(ResolvedModelOptionsSchema),
  leafId: HistoryPositionSchema,
  timeline: Type.Array(Type.Union([HistoryEntrySchema, RunTerminationSchema])),
});
export const SessionSummarySchema = Type.Object({
  ...SessionRecordSchema.properties,
  updatedAt: Type.String(),
  waitingForUser: Type.Boolean(),
  task: Type.Optional(ActiveTaskSchema),
  logError: Type.Optional(Type.String()),
  run: Type.Optional(RunSummarySchema),
});
const sequence = { epoch: Type.String(), sequence: Type.Integer({ minimum: 0 }) };
const status = { summary: SessionSummarySchema, run: Type.Optional(RunInfoSchema) };
export const SessionSnapshotSchema = Type.Object({
  ...sequence,
  ...status,
  ...RunHistorySchema.properties,
  partial: Type.String(),
  records: Type.Array(LiveRecordSchema),
  inputs: Type.Array(InboxEntrySchema),
});
export const SessionEventSchema = Type.Union([
  Type.Object({ ...sequence, type: Type.Literal('assistant-start') }),
  Type.Object({ ...sequence, type: Type.Literal('delta'), text: Type.String() }),
  Type.Object({
    ...sequence,
    type: Type.Literal('record-update'),
    operation: Type.Literal('set'),
    record: LiveRecordSchema,
  }),
  Type.Object({
    ...sequence,
    type: Type.Literal('record-update'),
    operation: Type.Literal('append'),
    id: Type.String(),
    channel: Type.String(),
    text: Type.String(),
  }),
  Type.Object({
    ...sequence,
    type: Type.Literal('record-update'),
    operation: Type.Literal('remove'),
    id: Type.String(),
  }),
  Type.Object({ ...sequence, type: Type.Literal('run'), run: RunInfoSchema, summary: SessionSummarySchema }),
  Type.Object({ ...sequence, ...status, type: Type.Literal('summary') }),
  Type.Object({
    ...sequence,
    ...status,
    type: Type.Literal('inputs'),
    inputs: Type.Array(InboxEntrySchema),
  }),
  Type.Object({
    ...sequence,
    ...status,
    type: Type.Literal('branch'),
    leafId: Type.String(),
    entries: Type.Array(HistoryEntrySchema),
    inputs: Type.Optional(Type.Array(InboxEntrySchema)),
    selection: Type.Optional(ResolvedModelOptionsSchema),
  }),
  Type.Object({ ...SessionSnapshotSchema.properties, type: Type.Literal('snapshot') }),
]);

import type { HistoryEntry } from '@mini-harness/transcript-view';
import type { LiveRecord } from '@mini-harness/record-presentation';
import type { Static } from 'typebox';
import { terminal } from '@mini-harness/tasks';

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
