import { thinkingPreference } from '../shared/selection.ts';
import {
  isThinkingLevel,
  type ThinkingLevel,
  type ThinkingPreference,
  type ModelSelection,
} from '@mini-harness/llm/vocabulary';
import { DomainError } from '@mini-harness/platform/errors';
import type { ModelCatalogPort } from './api.ts';
import type { NativeMessage } from '@mini-harness/llm/api';

import type { ProviderModel } from '../shared/catalog.ts';

function supportsThinking(level: ThinkingLevel, capabilities: ProviderModel) {
  if (level === 'off') return true;
  return (
    isThinkingLevel(level) &&
    capabilities.reasoning &&
    (!capabilities.thinkingLevels || capabilities.thinkingLevels.includes(level))
  );
}

export function resolveThinking(
  capabilities: ProviderModel,
  explicit: ThinkingPreference | undefined,
  inherited?: ThinkingPreference,
) {
  const level = thinkingPreference(explicit, inherited);
  if (level === 'default' || supportsThinking(level, capabilities)) return level;
  if (explicit !== undefined)
    throw new DomainError('invalid_input', 'The selected model does not support thinking level: ' + explicit);
  return 'default';
}

export function selectModel(
  catalog: ModelCatalogPort,
  choices: readonly ModelSelection[],
  unavailable = 'Configure a model before sending a message',
) {
  for (const choice of choices) {
    const resolved = catalog.resolve(choice);
    if (resolved) return resolved;
  }
  throw new DomainError('invalid_input', unavailable);
}

export function assertImageInput(capabilities: ProviderModel, count: number) {
  if (count && !capabilities.input.includes('image'))
    throw new DomainError(
      'invalid_input',
      'The selected model does not support image input. Choose an image-capable model and retry.',
    );
}

export function prepareModelMessages(
  capabilities: ProviderModel,
  messages: NativeMessage[],
): NativeMessage[] {
  if (capabilities.input.includes('image')) return messages;
  return messages.map((message) => {
    if (message.role === 'assistant' || !message.content.some(({ type }) => type === 'image')) return message;
    return {
      ...message,
      content: message.content.map((part) =>
        part.type === 'image' ? { type: 'text' as const, text: '[Image unavailable to this model]' } : part,
      ),
    };
  });
}

export { modelCandidates } from '../shared/selection.ts';
