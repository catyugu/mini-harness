import type { Context } from '@mini-harness/cordis';
import { modelCandidates, supportedThinking } from './shared.ts';
import {
  type ModelBinding,
  type ModelCatalogPort,
  type ModelChoice,
  type ModelOptions,
  type ResolvedModelOptions,
  type ThinkingLevel,
} from '@mini-harness/llm';

/** Pure choice over supplied catalog capabilities and preferences, independent of the caller's DI context. */
export type ModelSelectionPolicy = (
  sources: { models: Pick<ModelCatalogPort, 'list' | 'resolve'>; recent: ModelChoice | undefined },
  requested: ModelOptions,
  previous: ResolvedModelOptions | undefined,
) => { binding: ModelBinding; thinkingLevel?: ThinkingLevel } | string;

declare module '@mini-harness/cordis' {
  interface Context {
    harnessModelSelection: ModelSelectionPolicy;
  }
}

const defaultSelection: ModelSelectionPolicy = ({ models, recent }, item, previous) => {
  for (const choice of modelCandidates(item.model, previous?.model, recent)) {
    const binding = models.resolve(choice);
    if (!binding) continue;
    const thinkingLevel = supportedThinking(
      binding.capabilities.thinkingLevels,
      item.thinkingLevel,
      previous?.thinkingLevel,
    );
    if (!thinkingLevel && item.thinkingLevel != null)
      return 'The selected model does not support thinking level: ' + item.thinkingLevel;
    return { binding, ...(thinkingLevel && { thinkingLevel }) };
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
