import type { Context } from 'mini-harness/cordis';
import { modelCandidates, resolveThinking, selectModel } from '@mini-harness/models/selection';
import type { ModelSelectionPolicy } from '@mini-harness/models/api';

const defaultSelection: ModelSelectionPolicy = (ctx, item, previous) => {
  const choices = modelCandidates(
    item.model,
    previous?.model,
    ctx.get('harnessModelPreference')?.recent() ?? undefined,
  );
  const selected = selectModel(
    ctx.harnessModels,
    choices,
    item.model
      ? 'Unknown model: ' + item.model.provider + (item.model.id === undefined ? '' : '/' + item.model.id)
      : undefined,
  );
  const thinkingLevel = resolveThinking(selected.capabilities, item.thinkingLevel, previous?.thinkingLevel);
  return thinkingLevel === undefined ? { model: selected.model } : { model: selected.model, thinkingLevel };
};

export default {
  provide: ['harnessModelSelection'],
  apply(ctx: Context) {
    ctx.provide('harnessModelSelection', defaultSelection);
  },
};
