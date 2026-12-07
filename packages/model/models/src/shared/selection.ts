import type { ModelChoice, ModelSelection, ThinkingLevel } from '@mini-harness/llm/vocabulary';

export function modelCandidates(
  requested: ModelSelection | undefined,
  inherited: ModelChoice | undefined,
  recent: ModelChoice | undefined,
): readonly ModelSelection[] {
  if (requested) return [requested];
  return [inherited, recent].filter((choice) => choice != null);
}

export function thinkingPreference(explicit?: ThinkingLevel | null, inherited?: ThinkingLevel) {
  return explicit === undefined ? inherited : (explicit ?? undefined);
}
