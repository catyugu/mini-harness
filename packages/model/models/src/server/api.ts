import type { Context } from 'mini-harness/cordis';
import type { ModelChoice, ModelOptions, ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
export type { ModelSource, ModelCatalogPort, ResolvedModel, ModelBinding } from '@mini-harness/llm/api';

export type ModelSelectionPolicy = (
  scope: Context,
  requested: ModelOptions,
  previous: ResolvedModelOptions | undefined,
) => ResolvedModelOptions;

export interface ModelPreference {
  recent(): ModelChoice | null;
  remember(model: ModelChoice | null): Promise<void>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessModelPreference: ModelPreference;
    harnessModelSelection: ModelSelectionPolicy;
  }
  interface Events {
    'models/recent-changed'(): void;
  }
}
