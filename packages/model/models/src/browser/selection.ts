import type { ModelChoice, ModelOptions } from '@mini-harness/llm/vocabulary';
import type { ModelsData } from './api.ts';
import { modelCandidates } from '../shared/selection.ts';

export function previewModel(
  { models, recent }: ReturnType<ModelsData['get']>,
  options: ModelOptions,
  previous: ModelChoice | undefined,
) {
  const choices = modelCandidates(options.model, previous, recent ?? undefined);
  for (const choice of choices) {
    const model = models.find(
      (model) =>
        model.configured &&
        model.provider === choice.provider &&
        (choice.id === undefined || model.id === choice.id),
    );
    if (model) return model;
  }
}
