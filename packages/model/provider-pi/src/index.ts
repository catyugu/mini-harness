import type { Api, Model } from '@earendil-works/pi-ai';
import { thinkingLevels } from '@mini-harness/llm';
import { Type, type Static } from 'typebox';
import { ModelCostSchema } from '@earendil-works/pi-ai/providers/model-schema';
import { ProviderCompatSchema } from '@earendil-works/pi-ai/providers/compat-schema';

export const modelDefaults = { contextWindow: 128000, maxTokens: 8192 } as const;
export const maxModelTokens = 10000000;

const wire = Type.String({ minLength: 1 });
const levels = Type.Object(
  {
    ...Type.Partial(Type.Record(Type.Enum(thinkingLevels), wire)).properties,
    off: Type.Optional(Type.Union([wire, Type.Null()])),
  },
  { additionalProperties: false },
);
const compat = Type.Unsafe<NonNullable<Model<Api>['compat']>>({
  ...ProviderCompatSchema,
  additionalProperties: false,
});
const cost = Type.Unsafe<NonNullable<Model<Api>['cost']>>(ModelCostSchema);
export const ProviderModelSchema = Type.Object(
  {
    id: Type.String(),
    name: Type.String({ minLength: 1, maxLength: 160 }),
    input: Type.Array(Type.Enum(['text', 'image']), { minItems: 1, uniqueItems: true }),
    contextWindow: Type.Integer({ minimum: 1, maximum: maxModelTokens }),
    maxTokens: Type.Integer({ minimum: 1, maximum: maxModelTokens }),
    thinkingLevels: Type.Optional(levels),
    compat: Type.Optional(compat),
    cost: Type.Optional(cost),
    templateId: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
const ProviderInfoSchema = Type.Object({
  id: Type.String(),
  version: Type.String(),
  name: Type.String(),
  enabled: Type.Boolean(),
  configured: Type.Boolean(),
  storedCredential: Type.Boolean(),
  canSetKey: Type.Boolean(),
  custom: Type.Boolean(),
  baseUrl: Type.String(),
  api: Type.String(),
  models: Type.Array(ProviderModelSchema),
  defaultBaseUrl: Type.String(),
  endpointCustomized: Type.Boolean(),
  modelsCustomized: Type.Boolean(),
});
export const ProviderDirectorySchema = Type.Object({
  providers: Type.Array(ProviderInfoSchema),
  protocols: Type.Array(Type.Object({ api: Type.String(), label: Type.String() })),
});
export type ProviderModelDefinition = Static<typeof ProviderModelSchema>;
export type ProviderInfo = Static<typeof ProviderInfoSchema>;
export type ProviderDirectory = Static<typeof ProviderDirectorySchema>;
export type ProtocolInfo = ProviderDirectory['protocols'][number];
