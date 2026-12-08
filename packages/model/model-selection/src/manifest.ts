import type { Context } from 'mini-harness/cordis';
import { modelCandidates, resolveThinking } from '@mini-harness/models/selection';
import type { ModelSelectionPolicy } from '@mini-harness/models/api';

const defaultSelection: ModelSelectionPolicy = (ctx, item, previous) => {
  const choices = modelCandidates(
    item.model,
    previous?.model,
    ctx.get('harnessModelPreference')?.recent() ?? undefined,
  );
  for (const choice of choices) {
    const binding = ctx.harnessModels.resolve(choice);
    if (!binding) continue;
    const thinking = resolveThinking(binding.capabilities, item.thinkingLevel, previous?.thinkingLevel);
    return 'rejection' in thinking ? thinking : { binding, thinkingLevel: thinking.thinkingLevel };
  }
  return {
    rejection: item.model
      ? 'Unknown model: ' + item.model.provider + (item.model.id === undefined ? '' : '/' + item.model.id)
      : 'Configure a model before sending a message',
  };
};

export default {
  provide: ['harnessModelSelection'],
  apply(ctx: Context) {
    ctx.provide('harnessModelSelection', defaultSelection);
  },
};
