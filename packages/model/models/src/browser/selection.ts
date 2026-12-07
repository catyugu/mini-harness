import type { Context } from 'mini-harness/cordis';
import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import { modelCandidates } from '../shared/selection.ts';

export function previewModel(ctx: Context, options: ModelOptions, mode: string | undefined) {
  const { history } = ctx.miniRunProjection.get();
  const { models, recent } = ctx.miniModels.get();
  const choices = modelCandidates(
    options.model,
    history?.model,
    recent ?? undefined,
    Boolean(ctx.miniSessions.find(ctx.miniSelection.activeConversation)?.ownerId) || mode === 'steer',
  );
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
