import type { ModelChoice, ModelSelection, ThinkingPreference } from '@mini-harness/llm/vocabulary';

export function modelCandidates(
  requested: ModelSelection | undefined,
  inherited: ModelChoice | undefined,
  recent: ModelChoice | undefined,
): readonly ModelSelection[] {
  if (requested) return [requested];
  return [inherited, recent].filter((choice) => choice != null);
}

export function thinkingPreference(
  explicit: ThinkingPreference | undefined,
  inherited: ThinkingPreference | undefined,
): ThinkingPreference {
  return explicit ?? inherited ?? 'default';
}
