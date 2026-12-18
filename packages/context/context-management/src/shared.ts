import { defineRemoteService, type Remote } from '@mini-harness/transport/shared';
import { ModelChoiceSchema } from '@mini-harness/llm';
import { Type, type Static } from 'typebox';
import { publicConfigSchema } from '@mini-harness/config-schema';

export type ContextSettings = Static<typeof ConfigSchema>;
export type ContextState = Static<typeof ContextStateSchema>;
export type TokenTotals = NonNullable<ContextState['usage']>;

export function ratioIssue({ retainRatio, targetRatio, triggerRatio }: ContextSettings) {
  if (!(0 < retainRatio && retainRatio < targetRatio && targetRatio < triggerRatio && triggerRatio < 1))
    return 'Use 0 < retain < target < trigger < 100%.';
}

const fields = {
  autoCompact: Type.Boolean({ default: true }),
  triggerRatio: Type.Number({
    default: 0.8,
    exclusiveMinimum: 0,
    exclusiveMaximum: 1,
  }),
  targetRatio: Type.Number({
    default: 0.6,
    exclusiveMinimum: 0,
    exclusiveMaximum: 1,
  }),
  retainRatio: Type.Number({
    default: 0.16,
    exclusiveMinimum: 0,
    exclusiveMaximum: 1,
  }),
  summaryModel: Type.Union(
    [
      Type.Null(),
      Type.Object(
        {
          provider: Type.String({ minLength: 1, maxLength: 160 }),
          id: Type.String({ minLength: 1, maxLength: 160 }),
        },
        { additionalProperties: false },
      ),
    ],
    { default: null },
  ),
};

export const ConfigSchema = publicConfigSchema(Type.Object(fields, { additionalProperties: false }));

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
  read: {
    method: 'GET',
    path: '/api/sessions/:id/context',
    input: Type.Object({ id: Type.String() }),
    output: ContextStateSchema,
  },
  write: {
    method: 'PUT',
    path: '/api/sessions/:id/context',
    input: Type.Object({ id: Type.String(), settings: Type.Union([ConfigSchema, Type.Null()]) }),
    output: Type.Object({ ok: Type.Literal(true) }),
  },
  compact: {
    method: 'POST',
    path: '/api/sessions/:id/compact',
    input: Type.Object({ id: Type.String() }),
    output: Type.Object({ outcome: Type.Enum(['compacted', 'unchanged', 'cancelled']) }),
  },
});

declare module '@mini-harness/cordis' {
  interface Context {
    'remote.context-management': Remote.Client<typeof contextRemote>;
  }
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessContextManagement: {
      compact(id: string): Promise<'compacted' | 'unchanged' | 'cancelled'>;
      inspect(id: string): ContextState;
      configure(id: string, value: unknown): void;
    };
  }
}
