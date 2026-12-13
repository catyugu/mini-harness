import type { Api, Credential, Model } from '@earendil-works/pi-ai';
import type { ModelSummary } from '@mini-harness/llm';
import type { ProtocolInfo, ProviderInfo, ProviderModelDefinition } from '../index.ts';
import type { ProviderConnection } from './provider-settings.ts';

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

/** Pi connection management. Model routing remains solely in harnessModels. */
export interface ProviderAdministrationPort {
  available(): Promise<ModelSummary[]>;
  protocols(): ProtocolInfo[];
  providers(): ProviderInfo[];
  defaultModels(id: string): ProviderModelDefinition[];
  saveProvider(input: unknown, signal?: AbortSignal): Promise<string>;
  removeProvider(input: unknown, signal?: AbortSignal): Promise<string>;
  discoverModels(input: unknown, signal: AbortSignal): Promise<ProviderModelDefinition[]>;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessProviderAdministration: ProviderAdministrationPort;
  }
}
