import type { Context } from '@mini-harness/cordis';
import {
  isThinkingLevel,
  type ModelBinding,
  type ModelCatalogPort,
  type ModelChoice,
  type ModelOptions,
  type ModelSelection,
  type ProviderModel,
  type ResolvedModelOptions,
  type ThinkingLevel,
} from '@mini-harness/llm';

/** Pure choice over supplied catalog capabilities and preferences, independent of the caller's DI context. */
export type ModelSelectionPolicy = (
  sources: { models: Pick<ModelCatalogPort, 'list' | 'resolve'>; recent: ModelChoice | undefined },
  requested: ModelOptions,
  previous: ResolvedModelOptions | undefined,
) => { binding: ModelBinding; thinkingLevel?: ThinkingLevel } | string;

export interface ModelPreference {
  recent(): ModelChoice | null;
}

export function thinkingPreference(explicit?: ThinkingLevel | null, inherited?: ThinkingLevel) {
  return explicit === undefined ? inherited : (explicit ?? undefined);
}

export function supportsThinking(level: ThinkingLevel, levels: readonly ThinkingLevel[] | undefined) {
  return level === 'off' || (isThinkingLevel(level) && (!levels || levels.includes(level)));
}

export function resolveThinking(
  capabilities: ProviderModel,
  explicit?: ThinkingLevel | null,
  inherited?: ThinkingLevel,
): Pick<ResolvedModelOptions, 'thinkingLevel'> | string {
  const level = thinkingPreference(explicit, inherited);
  if (level === undefined) return {};
  if (supportsThinking(level, capabilities.reasoning ? capabilities.thinkingLevels : []))
    return { thinkingLevel: level };
  if (explicit !== undefined) return 'The selected model does not support thinking level: ' + explicit;
  return {};
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessModelPreference: ModelPreference;
    harnessModelSelection: ModelSelectionPolicy;
  }
  interface Events {
    'models/recent-changed'(): void;
  }
}

function modelCandidates(
  requested: ModelSelection | undefined,
  inherited: ModelChoice | undefined,
  recent: ModelChoice | undefined,
): readonly ModelSelection[] {
  if (requested) return [requested];
  const choices: ModelSelection[] = [];
  if (inherited) choices.push(inherited);
  if (recent && (recent.provider !== inherited?.provider || recent.id !== inherited?.id))
    choices.push(recent);
  return choices;
}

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
