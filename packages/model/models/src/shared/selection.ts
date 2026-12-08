import type {
  ModelChoice,
  ModelOptions,
  ModelSelection,
  ResolvedModelOptions,
  ThinkingPreference,
} from '@mini-harness/llm/vocabulary';

export function modelCandidates(
  requested: ModelOptions,
  inherited: ModelChoice | null,
  recent: ModelChoice | null,
): readonly ModelSelection[] {
  if (requested.model) return [requested.model];
  return [inherited, recent].filter((choice) => choice !== null);
}

export function thinkingPreference(
  requested: Pick<ModelOptions, 'thinkingLevel'>,
  inherited: Pick<ResolvedModelOptions, 'thinkingLevel'> | null,
): ThinkingPreference {
  return requested.thinkingLevel ?? inherited?.thinkingLevel ?? 'default';
}
