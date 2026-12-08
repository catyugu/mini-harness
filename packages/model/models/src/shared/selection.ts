import type { ModelChoice, ModelSelection, ThinkingPreference } from '@mini-harness/llm/vocabulary';

export function modelCandidates(
  requested?: ModelSelection,
  inherited?: ModelChoice,
  recent?: ModelChoice,
): readonly ModelSelection[] {
  if (requested) return [requested];
  return [inherited, recent].filter((choice) => choice !== undefined);
}

export function thinkingPreference(
  explicit?: ThinkingPreference,
  inherited?: ThinkingPreference,
): ThinkingPreference {
  return explicit ?? inherited ?? 'default';
}
