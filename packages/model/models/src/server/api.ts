import type { Context } from 'mini-harness/cordis';
import type {
  ModelChoice,
  ModelOptions,
  ResolvedModelOptions,
  ThinkingLevel,
} from '@mini-harness/llm/vocabulary';
import type { ModelBinding } from '@mini-harness/llm/api';
export type { ModelSource, ModelCatalogPort, ResolvedModel, ModelBinding } from '@mini-harness/llm/api';

export type ModelSelectionDecision =
  | { binding: ModelBinding; thinkingLevel?: ThinkingLevel }
  | { rejection: string };

export type ModelSelectionPolicy = (
  scope: Context,
  requested: ModelOptions,
  previous: ResolvedModelOptions | undefined,
) => ModelSelectionDecision;

export interface ModelPreference {
  recent(): ModelChoice | null;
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
