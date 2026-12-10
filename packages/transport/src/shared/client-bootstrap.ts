import { Type, type Static } from 'typebox';
import { endpoint } from './endpoint.ts';
/** Browser publication is a wire contract, independent of either runtime. */
export const BrowserEntrySchema = Type.Object({
  id: Type.String(),
  browser: Type.String(),
  styles: Type.Optional(Type.Array(Type.String())),
});
export const PublicPluginConfigSchema = Type.Object({
  config: Type.Record(Type.String(), Type.Unknown()),
  version: Type.String(),
});
export const BrowserBootstrapSchema = Type.Object({
  ui: Type.Array(BrowserEntrySchema),
  settings: Type.Record(Type.String(), PublicPluginConfigSchema),
  errors: Type.Optional(Type.Record(Type.String(), Type.String())),
});
export const BrowserProfileSchema = Type.Object({
  ...BrowserBootstrapSchema.properties,
  epoch: Type.String(),
  revision: Type.Number(),
});
export type BrowserEntry = Static<typeof BrowserEntrySchema>;
export type PublicPluginConfig = Static<typeof PublicPluginConfigSchema>;
export type BrowserBootstrap = Static<typeof BrowserBootstrapSchema>;
export type BrowserProfile = Static<typeof BrowserProfileSchema>;
export const bootstrapEndpoint = endpoint({
  method: 'GET',
  path: '/api/bootstrap',
  input: Type.Object({}),
  output: BrowserProfileSchema,
});
export const shutdownEndpoint = endpoint({
  method: 'POST',
  path: '/api/shutdown',
  input: Type.Object({}),
  output: Type.Object({ pid: Type.Number() }),
  status: 202,
});
