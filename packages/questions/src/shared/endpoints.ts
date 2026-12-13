import { defineRemoteService, endpoint, Type } from '@mini-harness/transport/endpoint';
import type { Static } from 'typebox';
import { question, answers } from './schema.ts';
const batch = { runId: Type.String(), callId: Type.String(), questions: Type.Array(question) };
const QuestionsSnapshotSchema = Type.Object({
  blocked: Type.Boolean(),
  time: Type.Number(),
  batches: Type.Array(
    Type.Union([
      Type.Object({ ...batch, state: Type.Literal('waiting'), deadline: Type.Number() }),
      Type.Object({ ...batch, state: Type.Literal('answered'), reply: Type.String() }),
      Type.Object({ ...batch, state: Type.Enum(['pending', 'closed']) }),
    ]),
  ),
});
export type QuestionsSnapshot = Static<typeof QuestionsSnapshotSchema>;
export type QuestionBatch = QuestionsSnapshot['batches'][number];

export const questionRemote = defineRemoteService('@catyugu/mini-harness/questions:1', {
  read: endpoint({
    method: 'GET',
    path: '/api/sessions/:id/questions',
    input: Type.Object({ id: Type.String() }),
    output: QuestionsSnapshotSchema,
  }),
  answer: endpoint({
    method: 'POST',
    path: '/api/sessions/:id/questions',
    input: Type.Object({ id: Type.String(), runId: Type.String(), callId: Type.String(), answers }),
    output: Type.Object({ ok: Type.Literal(true) }),
  }),
});
