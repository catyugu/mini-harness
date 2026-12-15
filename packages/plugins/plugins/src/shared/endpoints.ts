import {
  defineRemoteService,
  endpoint,
  Type,
  type Remote,
  type Static,
} from '@mini-harness/transport/endpoint';
const text = Type.Union([
  Type.String(),
  Type.Object({ en: Type.String(), zh: Type.Optional(Type.String()) }),
]);
export const PluginMetadataSchema = Type.Object({
  id: Type.String(),
  external: Type.Boolean(),
  toggle: Type.Boolean(),
  module: Type.Optional(Type.String()),
  error: Type.Optional(Type.String()),
  state: Type.Enum(['disabled', 'inactive', 'declared', 'ready', 'failed']),
  title: text,
  description: text,
  icon: Type.Optional(
    Type.Union([Type.String(), Type.Object({ path: Type.String(), viewBox: Type.Optional(Type.String()) })]),
  ),
});
export const pluginRemote = defineRemoteService('remote.plugins', {
  list: endpoint({
    method: 'GET',
    path: '/api/plugins',
    input: Type.Object({}),
    output: Type.Array(PluginMetadataSchema),
  }),
  diagnostics: endpoint({
    method: 'GET',
    path: '/api/plugins/diagnostics',
    input: Type.Object({}),
    output: Type.Array(
      Type.Object({
        id: Type.String(),
        services: Type.Record(Type.String(), Type.String()),
        provides: Type.Array(Type.String()),
        scope: Type.String(),
        source: Type.String(),
      }),
    ),
  }),
});

export type PluginMetadata = Static<typeof PluginMetadataSchema>;

declare module '@mini-harness/cordis' {
  interface Context {
    'remote.plugins': Remote.Client<typeof pluginRemote>;
  }
}
