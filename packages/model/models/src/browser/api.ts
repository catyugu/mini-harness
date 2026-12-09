import type { ModelChoice } from '@mini-harness/llm/vocabulary';
import type { ModelCatalog } from '../shared/catalog.ts';
import type { ProviderInfo, ProtocolInfo } from '../shared/pi-provider.ts';

export interface ModelsData {
  get(): ModelCatalog & {
    providers: ProviderInfo[];
    recent: ModelChoice | null;
    protocols: ProtocolInfo[];
    canManageProviders: boolean;
  };
  subscribe(listener: () => void, signal?: AbortSignal): () => void;
  refresh(): Promise<void>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniModels: ModelsData;
  }
}
