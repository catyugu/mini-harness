import { endpoint, Type } from '@mini-harness/transport/endpoint';
import { SessionRecordSchema } from '@mini-harness/sessions/identity';
import {
  HistoryPositionSchema,
  BranchesSchema,
  RunInfoSchema,
  RetryInputSchema,
  MessageInputProperties,
  QueueEntrySchema,
  MessageModeSchema,
} from './wire.ts';
const id = { id: Type.String() };
const run = { ...id, run: Type.String() };
const queue = Type.Array(QueueEntrySchema);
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
  queue: endpoint({ method: 'GET', path: '/api/sessions/:id/queue', input: Type.Object(id), output: queue }),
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
    output: RunInfoSchema,
    maxBody: 20 * 1024 * 1024,
  }),
  discardQueue: endpoint({
    method: 'DELETE',
    path: '/api/sessions/:id/queue',
    input: Type.Object(id),
    output: queue,
  }),
  discardInput: endpoint({
    method: 'DELETE',
    path: '/api/sessions/:id/queue/:item',
    input: Type.Object({ ...id, item: Type.String() }),
    output: queue,
  }),
  cancel: endpoint({
    method: 'POST',
    path: '/api/sessions/:id/runs/:run/cancel',
    input: Type.Object(run),
    output: Type.Object({ cancelled: Type.Boolean() }),
  }),
  retryInput: endpoint({
    method: 'GET',
    path: '/api/sessions/:id/runs/:run/input',
    input: Type.Object(run),
    output: Type.Union([RetryInputSchema, Type.Null()]),
  }),
  retry: endpoint({
    method: 'POST',
    path: '/api/sessions/:id/runs/:run/retry',
    input: Type.Object({ ...run, expectedLeafId: HistoryPositionSchema }),
    output: Type.Object({ ok: Type.Literal(true) }),
  }),
  current: endpoint({
    method: 'GET',
    path: '/api/sessions/:id/runs',
    input: Type.Object(id),
    output: Type.Object({ run: Type.Union([RunInfoSchema, Type.Null()]) }),
  }),
  submit: endpoint({
    method: 'POST',
    path: '/api/sessions/:id/runs',
    input: Type.Object(
      {
        ...id,
        ...MessageInputProperties,
        mode: Type.Optional(MessageModeSchema),
        messageId: Type.Optional(Type.String()),
        target: Type.Union([
          Type.Object({ leafId: HistoryPositionSchema }, { additionalProperties: false }),
          Type.Object({ runId: Type.String() }, { additionalProperties: false }),
        ]),
      },
      { additionalProperties: false },
    ),
    output: Type.Object({ messageId: Type.String() }),
    status: 202,
    maxBody: 20 * 1024 * 1024,
  }),
};
