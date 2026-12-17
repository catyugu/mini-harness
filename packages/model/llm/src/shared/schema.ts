import { Check } from 'typebox/value';
import { Type, type Static, type TObject } from 'typebox';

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

export type ModelSummary = Omit<Static<typeof ModelSummarySchema>, 'input' | 'thinkingLevels'> &
  Pick<ProviderModel, 'input' | 'thinkingLevels'>;

export interface ProviderModel {
  id: string;
  name: string;
  input: readonly ('text' | 'image')[];
  contextWindow: number;
  maxTokens: number;
  thinkingLevels: readonly ThinkingLevel[];
}

export const ThinkingLevelSchema = Type.Enum(thinkingLevels);
export const ModelChoiceSchema = Type.Object({
  provider: Type.String({ minLength: 1 }),
  id: Type.String({ minLength: 1 }),
});
const modelKey = Type.String({ minLength: 1, maxLength: 160 });
export const ModelSelectionSchema = Type.Object({
  provider: modelKey,
  id: Type.Optional(modelKey),
});
export const ModelOptionsProperties = {
  model: Type.Optional(ModelSelectionSchema),
  thinkingLevel: Type.Optional(Type.Union([ThinkingLevelSchema, Type.Null()])),
};

/** Later explicit fields win. Null resets thinking, omission retains the prior choice. */
export function modelOptions(inputs: readonly ModelOptions[]): ModelOptions | string {
  const options: ModelOptions = {};
  for (const { model, thinkingLevel } of inputs) {
    if (thinkingLevel !== undefined) {
      if (!Check(ModelOptionsProperties.thinkingLevel, thinkingLevel)) return 'Invalid thinking level';
      options.thinkingLevel = thinkingLevel;
    }
    if (model !== undefined) {
      if (!Check(ModelSelectionSchema, model)) return 'Invalid model choice';
      options.model = model;
    }
  }
  return options;
}

export const ResolvedModelOptionsSchema = Type.Object({
  model: ModelChoiceSchema,
  thinkingLevel: Type.Optional(ThinkingLevelSchema),
});
export const ModelSummarySchema = Type.Object({
  ...ModelChoiceSchema.properties,
  name: Type.String(),
  providerName: Type.Optional(Type.String()),
  configured: Type.Boolean(),
  thinkingLevels: Type.Array(ThinkingLevelSchema, { uniqueItems: true }),
  input: Type.Array(Type.Union([Type.Literal('text'), Type.Literal('image')])),
});
export const TextPartSchema = Type.Object({
  type: Type.Literal('text'),
  text: Type.String(),
  textSignature: Type.Optional(Type.String()),
});
export const ThinkingPartSchema = Type.Object({
  type: Type.Literal('thinking'),
  thinking: Type.String(),
  thinkingSignature: Type.Optional(Type.String()),
  redacted: Type.Optional(Type.Boolean()),
});
export const ToolCallPartSchema = Type.Object({
  type: Type.Literal('toolCall'),
  id: Type.String(),
  name: Type.String(),
  arguments: Type.Record(Type.String(), Type.Unknown()),
  thoughtSignature: Type.Optional(Type.String()),
  namespace: Type.Optional(Type.String()),
  argumentsError: Type.Optional(Type.String()),
});
export const AssistantContentSchema = Type.Array(
  Type.Union([TextPartSchema, ThinkingPartSchema, ToolCallPartSchema]),
);
