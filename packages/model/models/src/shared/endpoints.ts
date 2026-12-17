import { defineRemoteService, endpoint, type Remote } from '@mini-harness/transport/shared';
import { Type } from 'typebox';
import { ModelChoiceSchema, ModelSummarySchema } from '@mini-harness/llm';

export const ModelDirectorySchema = Type.Object({
  models: Type.Array(ModelSummarySchema),
  recent: Type.Union([ModelChoiceSchema, Type.Null()]),
});
export const modelRemote = defineRemoteService('remote.models', {
  directory: endpoint({
    method: 'GET',
    path: '/api/models',
    input: Type.Object({}),
    output: ModelDirectorySchema,
  }),
});
declare module '@mini-harness/cordis' {
  interface Context {
    'remote.models': Remote.Client<typeof modelRemote>;
  }
}
