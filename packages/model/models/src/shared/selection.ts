import type { ModelChoice, ModelOptions, ModelSelection, ThinkingLevel } from '@mini-harness/llm/vocabulary';

export function modelCandidates(
  requested: ModelOptions,
  inherited: ModelChoice | null,
  recent: ModelChoice | null,
): readonly ModelSelection[] {
  if (requested.model) return [requested.model];
  return [inherited, recent].filter((choice) => choice !== null);
}

export function thinkingPreference(requested: ModelOptions, inherited: ThinkingLevel | null) {
  return requested.thinkingLevel === 'default' ? null : (requested.thinkingLevel ?? inherited);
}
