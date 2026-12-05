import type { Context } from 'mini-harness/cordis';
import { modelCandidates, resolveThinking, selectModel } from '@mini-harness/models/selection';
import type { ModelSelectionPolicy } from './execution-api.ts';

const defaultSelection: ModelSelectionPolicy = (ctx, item, previous, { source, mode, parentId }) => {
  const inherit = parentId !== null || mode === 'steer' || source !== 'user';
  const choices = modelCandidates(
    item.model,
    previous?.model,
    ctx.get('harnessModelPreference')?.recent() ?? undefined,
    inherit,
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
    thinkingLevel: resolveThinking(selected.capabilities, item.thinkingLevel, previous?.thinkingLevel),
  };
};

export const metadata = {
  title: 'Model selection',
  description: 'Select the model and thinking level for conversation input.',
};

export default {
  provide: ['harnessModelSelection'],
  apply(ctx: Context) {
    ctx.provide('harnessModelSelection', defaultSelection);
  },
};
