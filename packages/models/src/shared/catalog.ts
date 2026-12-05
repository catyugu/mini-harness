import type { ModelSummary } from '@mini-harness/llm/vocabulary';
export type { ModelSummary, ProviderModel } from '@mini-harness/llm/vocabulary';

export interface ModelCatalog {
  models: ModelSummary[];
  providers: { id: string; name: string }[];
}
