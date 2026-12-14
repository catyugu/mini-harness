import type { Context } from '@mini-harness/cordis';
import {
  resolveThinking,
  type ModelSelectionPolicy,
  type ModelChoice,
  type ModelSelection,
} from '@mini-harness/llm';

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
