import type { ModelChoice } from '@mini-harness/llm/vocabulary';
export type { ModelSource, ModelCatalogPort, ResolvedModel, ModelBinding } from '@mini-harness/llm/api';

export interface ModelPreference {
  recent(): ModelChoice | null;
  remember(model: ModelChoice | null): Promise<void>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessModelPreference: ModelPreference;
  }
  interface Events {
    'models/recent-changed'(): void;
  }
}
