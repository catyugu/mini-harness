import { Type } from 'typebox';
import { publicConfigSchema } from '@mini-harness/plugin-api/config-schema';

export const childLimits = {
  maxDepth: { title: 'Maximum child depth', minimum: 0, maximum: 8, default: 1 },
  maxParallel: { title: 'Parallel children', minimum: 1, maximum: 16, default: 4 },
};

export const ConfigSchema = publicConfigSchema(
  Type.Object(
    {
      maxDepth: Type.Integer(childLimits.maxDepth),
      maxParallel: Type.Integer(childLimits.maxParallel),
      model: Type.Union(
        [
          Type.Null(),
          Type.Object(
            {
              provider: Type.String({ minLength: 1, maxLength: 160 }),
              id: Type.String({ minLength: 1, maxLength: 160 }),
            },
            { additionalProperties: false },
          ),
        ],
        { default: null },
      ),
    },
    { additionalProperties: false },
  ),
);
