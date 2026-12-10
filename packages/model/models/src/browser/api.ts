import type { ModelDirectory } from '../shared/providers.ts';

export interface ModelsData {
  get(): ModelDirectory;
  subscribe(listener: () => void, signal?: AbortSignal): () => void;
  refresh(): Promise<void>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniModels: ModelsData;
  }
}
