import type { Context } from 'mini-harness/cordis';
import type {
  ModelChoice,
  ModelOptions,
  ResolvedModelOptions,
  ThinkingLevel,
} from '@mini-harness/llm/vocabulary';
import type { ModelBinding } from '@mini-harness/llm/api';
export type { ModelSource, ModelCatalogPort, ResolvedModel, ModelBinding } from '@mini-harness/llm/api';

/** Return the selected binding and effective options, or a reason why selection is unavailable. */
export type ModelSelectionPolicy = (
  scope: Context,
  requested: ModelOptions,
  previous: ResolvedModelOptions | undefined,
) => { binding: ModelBinding; thinkingLevel?: ThinkingLevel } | string;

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
