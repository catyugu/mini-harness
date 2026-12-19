import { ModelChoiceSchema, type ModelChoice } from '@mini-harness/llm';
import { Type } from 'typebox';
import { publicConfigSchema } from '@mini-harness/config-schema';

export const modelChoiceKey = ({ provider, id }: ModelChoice) => JSON.stringify([provider, id]);

export const childLimits = {
  maxDepth: { title: 'Maximum child depth', minimum: 0, maximum: 8, default: 1 },
  maxParallel: { title: 'Parallel children', minimum: 1, maximum: 16, default: 4 },
};

export const ConfigSchema = publicConfigSchema(
  Type.Object(
    {
      maxDepth: Type.Integer(childLimits.maxDepth),
      maxParallel: Type.Integer(childLimits.maxParallel),
      allowModelSelection: Type.Boolean({ default: false }),
      allowedModels: Type.Array(ModelChoiceSchema, { default: [], uniqueItems: true }),
    },
    { additionalProperties: false },
  ),
);
