import type { Api, Model } from '@earendil-works/pi-ai';
import { Type, type Static } from 'typebox';
import { ThinkingLevelMapSchema, ModelCostSchema } from '@earendil-works/pi-ai/providers/model-schema';
import { ProviderCompatSchema } from '@earendil-works/pi-ai/providers/compat-schema';

export const providerIdPattern = /^[a-z][a-z0-9-]{0,63}$/;

export const modelDefaults = { contextWindow: 128000, maxTokens: 8192 } as const;
export const maxModelTokens = 10000000;

export function modelCapacity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= maxModelTokens;
}

// Pi owns these JSON schemas and types; TypeBox validates their actual schema at the wire boundary.
const thinkingLevelMap = Type.Unsafe<NonNullable<Model<Api>['thinkingLevelMap']>>(ThinkingLevelMapSchema);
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
    reasoning: Type.Boolean(),
    thinkingLevelMap: Type.Optional(thinkingLevelMap),
    compat: Type.Optional(compat),
    cost: Type.Optional(cost),
    templateId: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export const ProviderInfoSchema = Type.Object({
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
  hasConfiguredModel: Type.Boolean(),
});
export type ProviderModelDefinition = Static<typeof ProviderModelSchema>;
export type ProviderInfo = Static<typeof ProviderInfoSchema>;
export type ProviderDirectory = Static<typeof ProviderDirectorySchema>;
export type ProtocolInfo = ProviderDirectory['protocols'][number];
