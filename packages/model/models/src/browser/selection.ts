import type { Context } from 'mini-harness/cordis';
import type { ModelSelection } from '@mini-harness/llm/vocabulary';
import { modelCandidates } from '../shared/selection.ts';

export function previewModel(ctx: Context, requested?: ModelSelection) {
  const { history } = ctx.miniRunProjection.get();
  const { models, recent } = ctx.miniModels.get();
  const choices = modelCandidates(requested, history?.model ?? undefined, recent ?? undefined);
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
