/** Unresolved input selection; omitting the ID selects the provider's first visible model. */
export type ModelSelection = {
  provider: string;
  id: string | undefined;
};

export type ModelOptions = {
  model: ModelSelection | undefined;
  /** Undefined inherits; null selects the provider default. */
  thinkingLevel: ThinkingLevel | null | undefined;
};

export type ResolvedModelOptions = {
  model: ModelChoice;
  thinkingLevel: ThinkingLevel | null;
};

export interface ImagePart {
  readonly type: 'image';
  readonly mimeType: string;
  readonly data: string;
}

export type ModelChoice = {
  provider: string;
  id: string;
};
export interface ToolSchema {
  name: string;
  description: string;
  parameters: object;
}
export const thinkingLevels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ThinkingLevel = (typeof thinkingLevels)[number];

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
