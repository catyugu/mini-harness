import type { Context } from 'mini-harness/cordis';
import { modelCandidates, thinkingPreference } from '../shared/selection.ts';
import { isThinkingLevel, type ThinkingLevel, type ModelSelection } from '@mini-harness/llm/vocabulary';
import { DomainError } from '@mini-harness/platform/errors';
import type { ModelCatalogPort, ModelSelectionPolicy } from './api.ts';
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
  explicit?: ThinkingLevel | null,
  inherited?: ThinkingLevel,
) {
  const level = thinkingPreference(explicit, inherited);
  if (level === undefined || supportsThinking(level, capabilities)) return level;
  if (explicit !== undefined)
    throw new DomainError('invalid_input', 'The selected model does not support thinking level: ' + explicit);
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

const defaultSelection: ModelSelectionPolicy = (ctx, item, previous, inherit) => {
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
    ...selected,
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
