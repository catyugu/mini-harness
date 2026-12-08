import { DomainError } from '@mini-harness/platform/errors';
import { isThinkingLevel, type ModelOptions } from './vocabulary.ts';

export function parseModelOptions({
  model,
  thinkingLevel,
}: {
  model?: unknown;
  thinkingLevel?: unknown;
}): ModelOptions {
  const options: ModelOptions = {};
  if (thinkingLevel !== undefined) {
    if (thinkingLevel !== 'default' && !isThinkingLevel(thinkingLevel))
      throw new DomainError('invalid_input', 'Invalid thinking level');
    options.thinkingLevel = thinkingLevel;
  }
  if (model === undefined) return options;
  if (
    !model ||
    typeof model !== 'object' ||
    !('provider' in model) ||
    typeof model.provider !== 'string' ||
    !model.provider ||
    model.provider.length > 160
  )
    throw new DomainError('invalid_input', 'Invalid model choice');
  options.model = { provider: model.provider };
  if ('id' in model && model.id !== undefined) {
    if (typeof model.id !== 'string' || !model.id || model.id.length > 160)
      throw new DomainError('invalid_input', 'Invalid model choice');
    options.model.id = model.id;
  }
  return options;
}
