import type { ModelDirectory } from '@mini-harness/models/providers';
import type { ModelChoice } from '@mini-harness/llm/vocabulary';
import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import { modelCandidates } from '@mini-harness/llm/selection';

export function previewModel(
  { models, recent }: ModelDirectory,
  prior: ModelChoice | undefined,
  options: ModelOptions,
) {
  const choices = modelCandidates(options.model, prior, recent ?? undefined);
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
