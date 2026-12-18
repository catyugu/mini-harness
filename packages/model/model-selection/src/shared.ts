import type {
  ModelChoice,
  ModelSelection,
  ProviderModel,
  ResolvedModelOptions,
  ThinkingLevel,
} from '@mini-harness/llm';

/** Explicit choices never fall through. Only the caller knows which candidates are available. */
export function defaultModel<T>(
  requested: ModelSelection | undefined,
  previous: ModelChoice | undefined,
  recent: ModelChoice | undefined,
  resolve: (choice: ModelSelection) => T | undefined,
): T | undefined {
  if (requested) return resolve(requested);
  const inherited = previous && resolve(previous);
  if (
    inherited !== undefined ||
    !recent ||
    (previous?.provider === recent.provider && previous.id === recent.id)
  )
    return inherited;
  return resolve(recent);
}

export function resolveThinking(
  capabilities: Pick<ProviderModel, 'thinkingLevels'>,
  explicit?: ThinkingLevel | null,
  inherited?: ThinkingLevel,
): Pick<ResolvedModelOptions, 'thinkingLevel'> | string {
  const level = explicit === undefined ? inherited : explicit;
  if (level == null) return {};
  if (capabilities.thinkingLevels.includes(level)) return { thinkingLevel: level };
  if (explicit !== undefined) return 'The selected model does not support thinking level: ' + explicit;
  return {};
}
