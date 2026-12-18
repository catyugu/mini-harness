import type { Context } from '@mini-harness/cordis';
import { defaultModel, resolveThinking } from './shared.ts';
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
  const binding = defaultModel(item.model, previous?.model, recent, (choice) => models.resolve(choice));
  if (binding) {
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
