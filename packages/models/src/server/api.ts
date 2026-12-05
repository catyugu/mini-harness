import type { Context } from 'mini-harness/cordis';
import type { ModelBinding } from '@mini-harness/llm/api';
import type {
  ModelChoice,
  ModelOptions,
  ResolvedModelOptions,
  ThinkingLevel,
} from '@mini-harness/llm/vocabulary';
export type { ModelSource, ModelCatalogPort, ResolvedModel, ModelBinding } from '@mini-harness/llm/api';

export interface ModelPreference {
  recent(): ModelChoice | null;
  remember(model: ModelChoice | null): Promise<void>;
}

export type ModelSelectionPolicy = (
  scope: Context,
  requested: ModelOptions,
  previous: ResolvedModelOptions | undefined,
  preferPrevious: boolean,
) => ModelBinding & { thinkingLevel?: ThinkingLevel };

declare module 'mini-harness/cordis' {
  interface Context {
    harnessModelPreference: ModelPreference;
    harnessModelSelection: ModelSelectionPolicy;
  }
}
