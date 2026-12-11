import type { Api, Credential, Model } from '@earendil-works/pi-ai';
import type { ModelSummary } from '@mini-harness/llm/vocabulary';
import type { Context } from 'mini-harness/cordis';
import type { ProtocolInfo, ProviderInfo, ProviderModelDefinition } from '../shared/providers.ts';
import type { ProviderConnection } from './provider-settings.ts';
import type { PiModels } from './pi-adapter.ts';
import type { Provider } from './provider.ts';

export type CatalogModel = Model<Api>;
export interface CatalogProvider extends ProviderConnection {
  id: string;
  name: string;
  canSetKey: boolean;
  models: readonly CatalogModel[];
  apiKeyEnv?: string;
  headers?: Record<string, string | null>;
  /** Must settle on abort, including the provider's authentication deadline. */
  authStatus?(signal: AbortSignal): Promise<boolean>;
  endpointOverride?: string;
  discoveryKey?(credential: Credential | undefined, signal: AbortSignal): Promise<string | undefined>;
}

/** Management references active Entries. Model routing remains solely in harnessModels. */
export interface ProviderAdministrationPort {
  register(owner: Context, provider: Provider): void;
  available(): Promise<ModelSummary[]>;
  protocols(): ProtocolInfo[];
  providers(signal?: AbortSignal): Promise<ProviderInfo[]>;
  defaultModels(id: string): ProviderModelDefinition[];
  saveProvider(input: unknown, signal?: AbortSignal): Promise<string>;
  removeProvider(input: unknown, signal?: AbortSignal): Promise<string>;
  discoverModels(input: unknown, signal: AbortSignal): Promise<ProviderModelDefinition[]>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessPiModels: PiModels;
    harnessProviderAdministration: ProviderAdministrationPort;
  }
}
