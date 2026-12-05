import type { ModelChoice, ModelSelection, ThinkingLevel } from '@mini-harness/llm/vocabulary';

export function modelCandidates(
  requested: ModelSelection | undefined,
  inherited: ModelChoice | undefined,
  recent: ModelChoice | null | undefined,
  preferInherited: boolean,
): readonly (ModelSelection | undefined)[] {
  if (requested) return [requested];
  return preferInherited ? [inherited, recent ?? undefined] : [recent ?? undefined, inherited];
}

export function thinkingPreference(explicit?: ThinkingLevel | null, inherited?: ThinkingLevel) {
  return explicit === undefined ? inherited : (explicit ?? undefined);
}
