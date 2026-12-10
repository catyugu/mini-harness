import type { Static, TObject } from 'typebox';
import type {
  ModelChoiceSchema,
  ModelSelectionSchema,
  ModelOptionsProperties,
  ResolvedModelOptionsSchema,
  ModelSummarySchema,
} from './schema.ts';

/** Unresolved input selection; omitting the ID selects the provider's first visible model. */
export type ModelSelection = Static<typeof ModelSelectionSchema>;
export type ModelOptions = Static<TObject<typeof ModelOptionsProperties>>;
export type ResolvedModelOptions = Static<typeof ResolvedModelOptionsSchema>;

export interface ImagePart {
  readonly type: 'image';
  readonly mimeType: string;
  readonly data: string;
}

export type ModelChoice = Static<typeof ModelChoiceSchema>;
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

export type ModelSummary = Omit<Static<typeof ModelSummarySchema>, 'input'> & Pick<ProviderModel, 'input'>;

export interface ProviderModel {
  id: string;
  name: string;
  input: readonly ('text' | 'image')[];
  contextWindow: number;
  maxTokens: number;
  reasoning: boolean;
  thinkingLevels?: ThinkingLevel[];
}
