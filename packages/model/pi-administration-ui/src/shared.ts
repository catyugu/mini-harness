import { defineRemoteService, endpoint, type Remote } from '@mini-harness/transport/shared';
import { Type } from 'typebox';
import { ProviderModelSchema, ProviderDirectorySchema } from '@mini-harness/pi-administration/shared';
export const providerRemote = defineRemoteService('remote.provider-pi', {
  directory: endpoint({
    method: 'GET',
    path: '/api/providers',
    input: Type.Object({}),
    output: ProviderDirectorySchema,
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
    }),
    output: Type.Array(ProviderModelSchema),
  }),
  save: endpoint({
    method: 'PUT',
    path: '/api/providers',
    input: Type.Object(
      {
        id: Type.String(),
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
    input: Type.Object({ id: Type.String(), version: Type.String() }),
    output: Type.Object({ id: Type.String() }),
  }),
});

declare module '@mini-harness/cordis' {
  interface Context {
    'remote.provider-pi': Remote.Client<typeof providerRemote>;
  }
}
