import { defineRemoteService, type Remote } from '@mini-harness/transport/shared';
import { Type, type Static } from 'typebox';
import { ModelChoiceSchema, ModelSummarySchema, type ModelSummary } from '@mini-harness/llm';

export const ModelDirectorySchema = Type.Object({
  models: Type.Array(ModelSummarySchema),
  recent: Type.Union([ModelChoiceSchema, Type.Null()]),
});
export type ModelDirectory = Omit<Static<typeof ModelDirectorySchema>, 'models'> & { models: ModelSummary[] };
export const modelRemote = defineRemoteService('remote.models', {
  directory: {
    method: 'GET',
    path: '/api/models',
    input: Type.Object({}),
    output: ModelDirectorySchema,
  },
});
declare module '@mini-harness/cordis' {
  interface Context {
    'remote.models': Remote.Client<typeof modelRemote>;
  }
}
