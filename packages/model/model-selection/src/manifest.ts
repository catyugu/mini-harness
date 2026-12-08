import type { Context } from 'mini-harness/cordis';
import { findModel, modelCandidates, resolveThinking } from '@mini-harness/models/selection';
import type { ModelSelectionPolicy } from '@mini-harness/models/api';

const defaultSelection: ModelSelectionPolicy = (ctx, item, previous) => {
  const choices = modelCandidates(
    item.model,
    previous?.model,
    ctx.get('harnessModelPreference')?.recent() ?? undefined,
  );
  const binding = findModel(ctx.harnessModels, choices);
  if (!binding)
    return {
      rejection: item.model
        ? 'Unknown model: ' + item.model.provider + (item.model.id === undefined ? '' : '/' + item.model.id)
        : 'Configure a model before sending a message',
    };
  const thinking = resolveThinking(binding.capabilities, item.thinkingLevel, previous?.thinkingLevel);
  if ('rejection' in thinking) return thinking;
  return { binding, ...thinking };
};

export default {
  provide: ['harnessModelSelection'],
  apply(ctx: Context) {
    ctx.provide('harnessModelSelection', defaultSelection);
  },
};
