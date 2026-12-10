import { Type } from 'typebox';
import { thinkingLevels } from './vocabulary.ts';
export const ThinkingLevelSchema = Type.Enum(thinkingLevels);
export const ModelChoiceSchema = Type.Object({ provider: Type.String(), id: Type.String() });
export const ModelSelectionSchema = Type.Object({
  provider: Type.String(),
  id: Type.Optional(Type.String()),
});
export const ModelOptionsProperties = {
  model: Type.Optional(ModelSelectionSchema),
  thinkingLevel: Type.Optional(Type.Union([ThinkingLevelSchema, Type.Null()])),
};
export const ResolvedModelOptionsSchema = Type.Object({
  model: ModelChoiceSchema,
  thinkingLevel: Type.Optional(ThinkingLevelSchema),
});
export const ModelSummarySchema = Type.Object({
  ...ModelChoiceSchema.properties,
  name: Type.String(),
  configured: Type.Boolean(),
  thinkingLevels: Type.Array(ThinkingLevelSchema),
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
