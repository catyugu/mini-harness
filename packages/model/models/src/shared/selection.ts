import type { ModelChoice, ModelOptions, ModelSelection, ThinkingLevel } from '@mini-harness/llm/vocabulary';

export function modelCandidates(
  requested: ModelSelection | undefined,
  inherited: ModelChoice | undefined,
  recent: ModelChoice | undefined,
): readonly ModelSelection[] {
  if (requested) return [requested];
  return [inherited, recent].filter((choice) => choice != null);
}

export function thinkingPreference(explicit: ModelOptions['thinkingLevel'], inherited?: ThinkingLevel) {
  return explicit === 'default' ? undefined : (explicit ?? inherited);
}
