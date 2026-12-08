import { thinkingPreference } from '../shared/selection.ts';
import { isThinkingLevel, type ThinkingLevel, type ModelSelection } from '@mini-harness/llm/vocabulary';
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
  explicit?: ThinkingLevel | null,
  inherited: ThinkingLevel | null = null,
): { thinkingLevel: ThinkingLevel | null } | { rejection: string } {
  const level = thinkingPreference(explicit, inherited);
  if (level === null || supportsThinking(level, capabilities)) return { thinkingLevel: level };
  if (explicit !== undefined)
    return { rejection: 'The selected model does not support thinking level: ' + explicit };
  return { thinkingLevel: null };
}

export function findModel(catalog: ModelCatalogPort, choices: readonly ModelSelection[]) {
  for (const choice of choices) {
    const resolved = catalog.resolve(choice);
    if (resolved) return resolved;
  }
}

export function imageInputRejection(capabilities: ProviderModel, count: number): string | undefined {
  if (count && !capabilities.input.includes('image'))
    return 'The selected model does not support image input. Choose an image-capable model and retry.';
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
