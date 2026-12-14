import { Type } from 'typebox';
import { activeTaskStates, taskStates } from '@mini-harness/tasks';
import {
  AssistantContentSchema,
  ModelOptionsProperties,
  ResolvedModelOptionsSchema,
} from '@mini-harness/llm';
import { AttachmentSchema, StoredAttachmentSchema, MessageOriginSchema } from '@mini-harness/input';
import { messageModes } from './stream.ts';
import { SessionRecordSchema } from '@mini-harness/sessions/identity';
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
  type: Type.Literal('termination'),
  cancellationReason: RunInfoSchema.properties.cancellationReason,
  id: Type.String(),
  state: Type.Union([Type.Literal('failed'), Type.Literal('cancelled'), Type.Literal('interrupted')]),
  createdAt: Type.String(),
  finishedAt: Type.Optional(Type.String()),
  error: Type.Optional(Type.String()),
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
    attachments: Type.Array(StoredAttachmentSchema),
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
export const QueueEntrySchema = Type.Object({
  id: Type.String(),
  mode: MessageModeSchema,
  text: Type.String(),
  attachments: Type.Array(StoredAttachmentSchema),
  state: Type.Union([Type.Literal('pending'), Type.Literal('failed')]),
  origin: MessageOriginSchema,
  reason: Type.Optional(Type.String()),
});
export const RunHistorySchema = Type.Object({
  selection: Type.Optional(ResolvedModelOptionsSchema),
  leafId: HistoryPositionSchema,
  timeline: Type.Array(Type.Union([HistoryEntrySchema, RunTerminationSchema])),
});
export const InputMessageSchema = Type.Object({
  type: Type.Literal('input'),
  id: Type.String(),
  timestamp: Type.Number(),
  text: Type.String(),
  attachments: Type.Array(StoredAttachmentSchema),
  origin: MessageOriginSchema,
  state: Type.Union([Type.Literal('pending'), Type.Literal('failed')]),
  reason: Type.Optional(Type.String()),
});
export const SessionSummarySchema = Type.Object({
  ...SessionRecordSchema.properties,
  updatedAt: Type.String(),
  waitingForUser: Type.Boolean(),
  task: Type.Optional(ActiveTaskSchema),
  logError: Type.Optional(Type.String()),
  run: Type.Optional(RunSummarySchema),
});
export const SessionSnapshotSchema = Type.Object({
  ...RunHistorySchema.properties,
  timeline: Type.Array(Type.Union([HistoryEntrySchema, RunTerminationSchema, InputMessageSchema])),
  partial: Type.String(),
  records: Type.Array(LiveRecordSchema),
  run: Type.Optional(RunInfoSchema),
  queue: Type.Array(QueueEntrySchema),
  summary: SessionSummarySchema,
  epoch: Type.String(),
  sequence: Type.Integer({ minimum: 0 }),
});
const sequence = { epoch: Type.String(), sequence: Type.Integer({ minimum: 0 }) };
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
  Type.Object({
    ...sequence,
    type: Type.Literal('summary'),
    summary: SessionSummarySchema,
    run: Type.Optional(RunInfoSchema),
  }),
  Type.Object({
    ...sequence,
    type: Type.Literal('inputs'),
    summary: SessionSummarySchema,
    run: Type.Optional(RunInfoSchema),
    inputs: Type.Array(InputMessageSchema),
    queue: Type.Array(QueueEntrySchema),
  }),
  Type.Object({
    ...sequence,
    type: Type.Literal('branch'),
    summary: SessionSummarySchema,
    run: Type.Optional(RunInfoSchema),
    leafId: Type.String(),
    entries: Type.Array(HistoryEntrySchema),
    selection: Type.Optional(ResolvedModelOptionsSchema),
  }),
  Type.Object({ ...SessionSnapshotSchema.properties, type: Type.Literal('snapshot') }),
]);
export const MessageInputProperties = {
  message: Type.String(),
  attachments: Type.Optional(Type.Array(AttachmentSchema)),
  ...ModelOptionsProperties,
};
export const BranchesSchema = Type.Object({
  leafId: HistoryPositionSchema,
  heads: Type.Array(Type.String()),
});
