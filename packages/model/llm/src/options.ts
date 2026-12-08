import { DomainError } from '@mini-harness/platform/errors';
import { isThinkingLevel, type ModelOptions, type ModelSelection } from './vocabulary.ts';

export function parseModelOptions({
  model,
  thinkingLevel,
}: {
  model?: unknown;
  thinkingLevel?: unknown;
}): ModelOptions {
  if (thinkingLevel !== undefined && thinkingLevel !== null && !isThinkingLevel(thinkingLevel))
    throw new DomainError('invalid_input', 'Invalid thinking level');
  return { model: parseModelSelection(model), thinkingLevel };
}

function parseModelSelection(model: unknown): ModelSelection | undefined {
  if (model === undefined) return;
  if (
    !model ||
    typeof model !== 'object' ||
    !('provider' in model) ||
    typeof model.provider !== 'string' ||
    !model.provider ||
    model.provider.length > 160
  )
    throw new DomainError('invalid_input', 'Invalid model choice');
  const id = 'id' in model ? model.id : undefined;
  if (id !== undefined && (typeof id !== 'string' || !id || id.length > 160))
    throw new DomainError('invalid_input', 'Invalid model choice');
  return { provider: model.provider, id };
}
