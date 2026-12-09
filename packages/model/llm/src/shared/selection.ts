import type { NativeMessage } from './message.ts';
import {
  isThinkingLevel,
  type ModelChoice,
  type ModelSelection,
  type ProviderModel,
  type ResolvedModelOptions,
  type ThinkingLevel,
} from './vocabulary.ts';

export function modelCandidates(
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

export function thinkingPreference(explicit?: ThinkingLevel | null, inherited?: ThinkingLevel) {
  return explicit === undefined ? inherited : (explicit ?? undefined);
}

function supportsThinking(level: ThinkingLevel, capabilities: ProviderModel) {
  return (
    level === 'off' ||
    (isThinkingLevel(level) &&
      capabilities.reasoning &&
      (!capabilities.thinkingLevels || capabilities.thinkingLevels.includes(level)))
  );
}

export function resolveThinking(
  capabilities: ProviderModel,
  explicit?: ThinkingLevel | null,
  inherited?: ThinkingLevel,
): Pick<ResolvedModelOptions, 'thinkingLevel'> | string {
  const level = thinkingPreference(explicit, inherited);
  if (level === undefined) return {};
  if (supportsThinking(level, capabilities)) return { thinkingLevel: level };
  if (explicit !== undefined) return 'The selected model does not support thinking level: ' + explicit;
  return {};
}

export function imageInputError(
  capabilities: Pick<ProviderModel, 'input'>,
  count: number,
): string | undefined {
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
