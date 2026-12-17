import { ModelOptionsProperties } from '@mini-harness/llm';
import { endpoint } from '@mini-harness/transport/shared';
import { Type } from 'typebox';
import { SessionRecordSchema, SessionSearchResultSchema } from '@mini-harness/session-data';
import {
  SubmissionTarget,
  SessionSummarySchema,
  SessionSnapshotSchema,
  RunHistorySchema,
  SessionEventSchema,
  HistoryPositionSchema,
  InboxEntrySchema,
  MessageModeSchema,
} from '@mini-harness/conversation-stream/shared';
const MessageInputProperties = {
  message: Type.String(),
  messageId: Type.Optional(Type.String()),
  references: Type.Optional(Type.Record(Type.String(), Type.String({ maxLength: 256 }))),
  ...ModelOptionsProperties,
};
const BranchesSchema = Type.Object({
  leafId: HistoryPositionSchema,
  heads: Type.Array(Type.String()),
});

const id = { id: Type.String() };
const run = { ...id, run: Type.String() };
const inputs = Type.Array(InboxEntrySchema);
export const executionEndpoints = {
  branches: endpoint({
    method: 'GET',
    path: '/api/sessions/:id/branches',
    input: Type.Object(id),
    output: BranchesSchema,
  }),
  selectBranch: endpoint({
    method: 'POST',
    path: '/api/sessions/:id/branches/select',
    input: Type.Object(
      { ...id, leafId: HistoryPositionSchema, expectedLeafId: HistoryPositionSchema },
      { additionalProperties: false },
    ),
    output: BranchesSchema,
  }),
  fork: endpoint({
    method: 'POST',
    path: '/api/sessions/:id/fork',
    input: Type.Object(
      { ...id, sourceEntryId: HistoryPositionSchema, title: Type.Optional(Type.String()) },
      { additionalProperties: false },
    ),
    output: SessionRecordSchema,
    status: 201,
  }),
  revise: endpoint({
    method: 'POST',
    path: '/api/sessions/:id/revise',
    input: Type.Object(
      {
        ...id,
        ...MessageInputProperties,
        sourceEntryId: Type.String(),
        expectedLeafId: HistoryPositionSchema,
      },
      { additionalProperties: false },
    ),
    output: Type.Object({ messageId: Type.String() }),
    status: 202,
  }),
  discardQueue: endpoint({
    method: 'DELETE',
    path: '/api/sessions/:id/queue',
    input: Type.Object(id),
    output: inputs,
  }),
  discardInput: endpoint({
    method: 'DELETE',
    path: '/api/sessions/:id/queue/:item',
    input: Type.Object({ ...id, item: Type.String() }),
    output: inputs,
  }),
  cancel: endpoint({
    method: 'POST',
    path: '/api/sessions/:id/tasks/:taskId/cancel',
    input: Type.Object({ ...id, taskId: Type.String() }),
    output: Type.Object({ cancelled: Type.Boolean() }),
  }),
  retry: endpoint({
    method: 'POST',
    path: '/api/sessions/:id/runs/:run/retry',
    input: Type.Object({ ...run, expectedLeafId: HistoryPositionSchema, ...ModelOptionsProperties }),
    output: Type.Object({ ok: Type.Literal(true) }),
  }),
  submit: endpoint({
    method: 'POST',
    path: '/api/sessions/:id/runs',
    input: Type.Object(
      {
        ...id,
        ...MessageInputProperties,
        mode: Type.Optional(MessageModeSchema),
        target: SubmissionTarget,
      },
      { additionalProperties: false },
    ),
    output: Type.Object({ messageId: Type.String() }),
    status: 202,
  }),
};

export const conversationEndpoints = {
  create: endpoint({
    method: 'POST',
    path: '/api/conversations',
    input: Type.Object(
      {
        workspaceId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
        options: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
        ...MessageInputProperties,
        mode: Type.Optional(MessageModeSchema),
      },
      { additionalProperties: false },
    ),
    output: Type.Object({ session: SessionSummarySchema, messageId: Type.String() }),
    status: 201,
  }),
  search: endpoint({
    method: 'GET',
    path: '/api/sessions/search',
    input: Type.Object({ q: Type.String({ maxLength: 120 }) }),
    output: Type.Array(SessionSearchResultSchema),
  }),
  summaries: endpoint({
    method: 'GET',
    path: '/api/session-summaries',
    input: Type.Object({ id: Type.Optional(Type.Array(Type.String(), { maxItems: 100 })) }),
    output: Type.Array(SessionSummarySchema),
  }),
  snapshot: endpoint({
    method: 'GET',
    path: '/api/sessions/:id/history',
    input: Type.Object({ id: Type.String() }, { additionalProperties: false }),
    output: SessionSnapshotSchema,
  }),
  history: endpoint({
    method: 'GET',
    path: '/api/sessions/:id/branch-history',
    input: Type.Object({ id: Type.String(), leafId: Type.String() }),
    output: RunHistorySchema,
  }),
  events: endpoint({
    method: 'GET',
    path: '/api/sessions/:id/events',
    input: Type.Object({
      id: Type.String(),
      epoch: Type.Optional(Type.String()),
      after: Type.Optional(Type.Integer({ minimum: 0 })),
    }),
    output: SessionEventSchema,
    stream: true,
  }),
};
