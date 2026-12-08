/** Unresolved input selection; omitting the ID selects the provider's first visible model. */
export interface ModelSelection {
  provider: string;
  id?: string;
}

/** Sparse overrides; omission inherits the previous selection. */
export interface ModelOptions {
  model?: ModelSelection;
  thinkingLevel?: ThinkingPreference;
}

export interface ResolvedModelOptions {
  model: ModelChoice;
  thinkingLevel: ThinkingPreference;
}

export interface ImagePart {
  readonly type: 'image';
  readonly mimeType: string;
  readonly data: string;
}

export interface ModelChoice {
  provider: string;
  id: string;
}
export interface ToolSchema {
  name: string;
  description: string;
  parameters: object;
}
export const thinkingLevels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ThinkingLevel = (typeof thinkingLevels)[number];
export type ThinkingPreference = ThinkingLevel | 'default';

export function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return thinkingLevels.some((level) => level === value);
}

export const toolNamePattern = /^[a-zA-Z0-9_-]{1,64}$/;

export interface ModelSummary extends ModelChoice {
  name: string;
  configured: boolean;
  thinkingLevels: ThinkingLevel[];
  input: readonly ('text' | 'image')[];
}

export interface ProviderModel {
  id: string;
  name: string;
  input: readonly ('text' | 'image')[];
  contextWindow: number;
  maxTokens: number;
  reasoning: boolean;
  thinkingLevels?: ThinkingLevel[];
}
