import { endpoint, Type } from '@mini-harness/transport/endpoint';
import { SessionRecordSchema, SessionSearchResultSchema } from '@mini-harness/sessions/identity';
import {
  RunSummarySchema,
  RunSnapshotSchema,
  RunHistorySchema,
  RunEventSchema,
} from '@mini-harness/conversation-execution/wire';
export const SessionSummarySchema = Type.Object({
  ...SessionRecordSchema.properties,
  updatedAt: Type.String(),
  waitingForUser: Type.Boolean(),
  logError: Type.Optional(Type.String()),
  run: Type.Optional(RunSummarySchema),
});
export const conversationEndpoints = {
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
    output: RunSnapshotSchema,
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
      run: Type.String({ minLength: 1 }),
      after: Type.Optional(Type.Integer({ minimum: 0 })),
    }),
    output: RunEventSchema,
    stream: true,
  }),
};
