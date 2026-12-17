import { defineRemoteService, endpoint, type Remote } from '@mini-harness/transport/shared';
import { Type } from 'typebox';
import { ModelChoiceSchema } from '@mini-harness/llm';
import { ConfigSchema } from './state.ts';
const tokens = Type.Object({
  input: Type.Number(),
  cacheRead: Type.Number(),
  cacheWrite: Type.Optional(Type.Number()),
  output: Type.Number(),
});
export const ContextStateSchema = Type.Object({
  settings: ConfigSchema,
  customized: Type.Boolean(),
  occupancy: Type.Optional(
    Type.Object({
      model: ModelChoiceSchema,
      total: Type.Number(),
      system: Type.Number(),
      tools: Type.Number(),
      messages: Type.Number(),
      window: Type.Number(),
      budget: Type.Number(),
      estimated: Type.Boolean(),
    }),
  ),
  turns: Type.Number(),
  steps: Type.Number(),
  modelMs: Type.Optional(Type.Number()),
  toolMs: Type.Optional(Type.Number()),
  ttftMs: Type.Optional(Type.Number()),
  tokensPerSecond: Type.Optional(Type.Number()),
  usage: Type.Optional(tokens),
  assistantUsage: Type.Record(Type.String(), tokens),
});
export const contextRemote = defineRemoteService('remote.context-management', {
  read: endpoint({
    method: 'GET',
    path: '/api/sessions/:id/context',
    input: Type.Object({ id: Type.String() }),
    output: ContextStateSchema,
  }),
  write: endpoint({
    method: 'PUT',
    path: '/api/sessions/:id/context',
    input: Type.Object({ id: Type.String(), settings: Type.Union([ConfigSchema, Type.Null()]) }),
    output: Type.Object({ ok: Type.Literal(true) }),
  }),
  compact: endpoint({
    method: 'POST',
    path: '/api/sessions/:id/compact',
    input: Type.Object({ id: Type.String() }),
    output: Type.Object({ outcome: Type.Enum(['compacted', 'unchanged', 'cancelled']) }),
  }),
});

declare module '@mini-harness/cordis' {
  interface Context {
    'remote.context-management': Remote.Client<typeof contextRemote>;
  }
}
