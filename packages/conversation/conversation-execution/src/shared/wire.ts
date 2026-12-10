import { Type } from 'typebox';
import {
  AssistantContentSchema,
  ModelOptionsProperties,
  ResolvedModelOptionsSchema,
} from '@mini-harness/llm/schema';
import { AttachmentSchema, StoredAttachmentSchema, MessageOriginSchema } from '@mini-harness/input/schema';
import { messageModes } from './stream.ts';
export const HistoryPositionSchema = Type.Union([Type.String(), Type.Null()]);
export const TaskStateSchema = Type.Enum([
  'queued',
  'running',
  'waiting',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
]);
export const RunInfoSchema = Type.Object({
  inputEntryId: HistoryPositionSchema,
  answerEntryId: Type.Optional(Type.String()),
  sequence: Type.Integer({ minimum: 0 }),
  id: Type.String(),
  sessionId: Type.String(),
  state: TaskStateSchema,
  createdAt: Type.String(),
  startedAt: Type.Optional(Type.String()),
  finishedAt: Type.Optional(Type.String()),
  error: Type.Optional(Type.String()),
  /** The latest failed Run has input available for explicit resubmission. */
  retryable: Type.Optional(Type.Literal(true)),
});
export const RunSummarySchema = Type.Pick(RunInfoSchema, ['id', 'state', 'createdAt', 'finishedAt', 'error']);
export const RunTerminationSchema = Type.Object({
  type: Type.Literal('termination'),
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
  activity: Type.Optional(Type.String()),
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
export const RunProjectionSchema = Type.Object({
  ...RunHistorySchema.properties,
  partial: Type.String(),
  records: Type.Array(LiveRecordSchema),
  run: Type.Optional(RunInfoSchema),
});
export const RunSnapshotSchema = Type.Object({
  ...RunProjectionSchema.properties,
  queue: Type.Array(QueueEntrySchema),
});
const sequence = { sequence: Type.Integer({ minimum: 0 }) };
export const RunEventSchema = Type.Union([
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
  Type.Object({ ...sequence, type: Type.Literal('run'), run: RunInfoSchema }),
  Type.Object({
    ...sequence,
    type: Type.Literal('branch'),
    leafId: Type.String(),
    entries: Type.Array(HistoryEntrySchema),
    selection: Type.Optional(ResolvedModelOptionsSchema),
    forked: Type.Boolean(),
  }),
  Type.Object({
    ...sequence,
    ...RunProjectionSchema.properties,
    type: Type.Literal('snapshot'),
    run: RunInfoSchema,
  }),
]);
export const MessageInputProperties = {
  message: Type.String(),
  attachments: Type.Optional(Type.Array(AttachmentSchema)),
  ...ModelOptionsProperties,
};
export const RetryInputSchema = Type.Object({
  ...MessageInputProperties,
  attachments: Type.Array(AttachmentSchema),
  missing: Type.Array(Type.String()),
});
export const BranchesSchema = Type.Object({
  leafId: HistoryPositionSchema,
  heads: Type.Array(Type.String()),
});
