import type { Context } from '@catyugu/mini-harness/cordis';
import { modelCandidates, resolveThinking, type ModelSelectionPolicy } from '@mini-harness/llm/selection';

const defaultSelection: ModelSelectionPolicy = ({ models, recent }, item, previous) => {
  const choices = modelCandidates(item.model, previous?.model, recent);
  for (const choice of choices) {
    const binding = models.resolve(choice);
    if (!binding) continue;
    const thinking = resolveThinking(binding.capabilities, item.thinkingLevel, previous?.thinkingLevel);
    return typeof thinking === 'string' ? thinking : { binding, ...thinking };
  }
  if (!item.model) return 'Configure a model before sending a message';
  const suffix = item.model.id === undefined ? '' : '/' + item.model.id;
  return 'Unknown model: ' + item.model.provider + suffix;
};

export default {
  provide: ['harnessModelSelection'],
  apply(ctx: Context) {
    ctx.provide('harnessModelSelection', defaultSelection);
  },
};
