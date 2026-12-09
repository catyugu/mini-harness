import type { Context } from 'mini-harness/cordis';
import { modelCandidates, resolveThinking, selectModel } from '@mini-harness/models/selection';
import type { ModelSelectionPolicy } from '@mini-harness/models/api';

const defaultSelection: ModelSelectionPolicy = (ctx, item, previous) => {
  const choices = modelCandidates(
    item.model,
    previous?.model,
    ctx.get('harnessModelPreference')?.recent() ?? undefined,
  );
  let unavailable: string | undefined;
  if (item.model) {
    unavailable = 'Unknown model: ' + item.model.provider;
    if (item.model.id !== undefined) unavailable += '/' + item.model.id;
  }
  const binding = selectModel(ctx.harnessModels, choices, unavailable);
  const thinkingLevel = resolveThinking(binding.capabilities, item.thinkingLevel, previous?.thinkingLevel);
  return { binding, ...(thinkingLevel === undefined ? {} : { thinkingLevel }) };
};

export default {
  provide: ['harnessModelSelection'],
  apply(ctx: Context) {
    ctx.provide('harnessModelSelection', defaultSelection);
  },
};
