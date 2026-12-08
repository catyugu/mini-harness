import type { Context } from 'mini-harness/cordis';
import { modelCandidates, resolveThinking, selectModel } from '@mini-harness/models/selection';
import type { ModelSelectionPolicy } from '@mini-harness/models/api';

const defaultSelection: ModelSelectionPolicy = (ctx, item, previous) => {
  const choices = modelCandidates(
    item,
    previous?.model ?? null,
    ctx.get('harnessModelPreference')?.recent() ?? null,
  );
  const selected = selectModel(
    ctx.harnessModels,
    choices,
    item.model
      ? 'Unknown model: ' + item.model.provider + (item.model.id === undefined ? '' : '/' + item.model.id)
      : undefined,
  );
  return {
    model: selected.model,
    thinkingLevel: resolveThinking(selected.capabilities, item, previous?.thinkingLevel ?? null),
  };
};

export default {
  provide: ['harnessModelSelection'],
  apply(ctx: Context) {
    ctx.provide('harnessModelSelection', defaultSelection);
  },
};
