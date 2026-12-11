import { endpoint, Type } from '@mini-harness/transport/endpoint';
const text = Type.Union([
  Type.String(),
  Type.Object({ en: Type.String(), zh: Type.Optional(Type.String()) }),
]);
export const PluginMetadataSchema = Type.Object({
  id: Type.String(),
  external: Type.Boolean(),
  module: Type.Optional(Type.String()),
  packageName: Type.Optional(Type.String()),
  version: Type.Optional(Type.String()),
  error: Type.Optional(Type.String()),
  state: Type.Enum(['disabled', 'inactive', 'ready', 'failed']),
  title: text,
  description: text,
  icon: Type.Optional(
    Type.Union([Type.String(), Type.Object({ path: Type.String(), viewBox: Type.Optional(Type.String()) })]),
  ),
});
export const pluginEndpoints = {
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
};
