import type { ModelChoice, ModelSelection, ThinkingLevel } from '@mini-harness/llm';

export function modelCandidates(
  requested: ModelSelection | undefined,
  inherited: ModelChoice | undefined,
  recent: ModelChoice | null | undefined,
): readonly ModelSelection[] {
  if (requested) return [requested];
  const candidates = inherited ? [inherited] : [];
  if (recent && (inherited?.provider !== recent.provider || inherited.id !== recent.id))
    candidates.push(recent);
  return candidates;
}

/** Null means no supported level. Only admission can reject an explicit request. */
export function supportedThinking(
  levels: readonly ThinkingLevel[],
  explicit?: ThinkingLevel | null,
  inherited?: ThinkingLevel,
): ThinkingLevel | null {
  const level = explicit === undefined ? inherited : explicit;
  return level && levels.includes(level) ? level : null;
}
