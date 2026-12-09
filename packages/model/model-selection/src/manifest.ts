import type { Context } from 'mini-harness/cordis';
import { resolveThinking } from '@mini-harness/models/selection';
import type { ModelSelectionPolicy } from '@mini-harness/models/api';

const defaultSelection: ModelSelectionPolicy = (ctx, item, previous) => {
  const catalog = ctx.harnessModels;
  const choice = item.model ?? previous?.model;
  let binding = choice && catalog.resolve(choice);
  if (!binding && item.model) {
    const suffix = item.model.id === undefined ? '' : '/' + item.model.id;
    return 'Unknown model: ' + item.model.provider + suffix;
  }
  if (!binding) {
    const recent = ctx.get('harnessModelPreference')?.recent();
    if (recent) binding = catalog.resolve(recent);
  }
  if (!binding) return 'Configure a model before sending a message';
  const thinking = resolveThinking(binding.capabilities, item.thinkingLevel, previous?.thinkingLevel);
  return typeof thinking === 'string' ? thinking : { binding, ...thinking };
};

export default {
  provide: ['harnessModelSelection'],
  apply(ctx: Context) {
    ctx.provide('harnessModelSelection', defaultSelection);
  },
};
