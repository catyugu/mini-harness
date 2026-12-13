import { Type, type Static } from 'typebox';
import { endpoint } from './endpoint.ts';
/** Browser publication is a wire contract, independent of either runtime. */
const BrowserEntrySchema = Type.Object({
  id: Type.String(),
  browser: Type.String(),
  styles: Type.Array(Type.String()),
});
const PublicPluginConfigSchema = Type.Object({
  config: Type.Record(Type.String(), Type.Unknown()),
  version: Type.String(),
});
const RemoteProviderSchema = Type.Object({
  key: Type.String({ pattern: '^remote:' }),
  provider: Type.String(),
});
export type RemoteProvider = Static<typeof RemoteProviderSchema>;
const BrowserProfileSchema = Type.Object({
  ui: Type.Array(BrowserEntrySchema),
  services: Type.Array(RemoteProviderSchema),
  settings: Type.Record(Type.String(), PublicPluginConfigSchema),
  errors: Type.Optional(Type.Record(Type.String(), Type.String())),
  epoch: Type.String(),
  revision: Type.Number(),
});
export type BrowserEntry = Static<typeof BrowserEntrySchema>;
export type PublicPluginConfig = Static<typeof PublicPluginConfigSchema>;
export type BrowserProfile = Static<typeof BrowserProfileSchema>;
export type BrowserBootstrap = Omit<BrowserProfile, 'epoch' | 'revision'>;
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
