import { defineRemoteService, endpoint, Type, type Remote } from '@mini-harness/transport/endpoint';
import { ModelChoiceSchema, ModelSummarySchema } from '@mini-harness/llm';
import { ThinkingLevelMapSchema, ModelCostSchema } from '@earendil-works/pi-ai/providers/model-schema';
import { ProviderCompatSchema } from '@earendil-works/pi-ai/providers/compat-schema';
import type { ProviderModelDefinition } from '../index.ts';
// Pi owns these JSON schemas and types; TypeBox validates their actual schema at the wire boundary.
const thinkingLevelMap =
  Type.Unsafe<NonNullable<ProviderModelDefinition['thinkingLevelMap']>>(ThinkingLevelMapSchema);
const compat = Type.Unsafe<NonNullable<ProviderModelDefinition['compat']>>(ProviderCompatSchema);
const cost = Type.Unsafe<NonNullable<ProviderModelDefinition['cost']>>(ModelCostSchema);
export const ProviderModelSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  input: Type.Array(Type.Enum(['text', 'image'])),
  contextWindow: Type.Number(),
  maxTokens: Type.Number(),
  reasoning: Type.Boolean(),
  thinkingLevelMap: Type.Optional(thinkingLevelMap),
  compat: Type.Optional(compat),
  cost: Type.Optional(cost),
  templateId: Type.Optional(Type.String()),
});
export const ProviderInfoSchema = Type.Object({
  id: Type.String(),
  entryId: Type.String(),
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
export const ModelDirectorySchema = Type.Object({
  models: Type.Array(ModelSummarySchema),
  providers: Type.Array(ProviderInfoSchema),
  recent: Type.Union([ModelChoiceSchema, Type.Null()]),
  protocols: Type.Array(Type.Object({ api: Type.String(), label: Type.String() })),
  canManageProviders: Type.Boolean(),
});
export const modelRemote = defineRemoteService('remote.models', {
  directory: endpoint({
    method: 'GET',
    path: '/api/models',
    input: Type.Object({}),
    output: ModelDirectorySchema,
  }),
  providers: endpoint({
    method: 'GET',
    path: '/api/providers',
    input: Type.Object({}),
    output: Type.Array(ProviderInfoSchema),
  }),
  defaults: endpoint({
    method: 'GET',
    path: '/api/providers/:id/default-models',
    input: Type.Object({ id: Type.String() }),
    output: Type.Array(ProviderModelSchema),
  }),
  discover: endpoint({
    method: 'POST',
    path: '/api/providers/discovery',
    input: Type.Object({
      api: Type.String(),
      baseUrl: Type.String(),
      key: Type.Optional(Type.String()),
      id: Type.Optional(Type.String()),
      entryId: Type.Optional(Type.String()),
    }),
    output: Type.Array(ProviderModelSchema),
  }),
  save: endpoint({
    method: 'PUT',
    path: '/api/providers',
    input: Type.Object(
      {
        id: Type.String(),
        entryId: Type.Optional(Type.String()),
        version: Type.Optional(Type.String()),
        create: Type.Optional(Type.Literal(true)),
        name: Type.Optional(Type.String()),
        api: Type.Optional(Type.String()),
        baseUrl: Type.Optional(Type.String()),
        models: Type.Optional(Type.Array(ProviderModelSchema)),
        key: Type.Optional(Type.String()),
      },
      { additionalProperties: false },
    ),
    output: Type.Object({ id: Type.String() }),
  }),
  remove: endpoint({
    method: 'DELETE',
    path: '/api/providers',
    input: Type.Object({ id: Type.String(), entryId: Type.String(), version: Type.String() }),
    output: Type.Object({ id: Type.String() }),
  }),
});

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    'remote.models': Remote.Client<typeof modelRemote>;
  }
}
