import { Type } from 'typebox';
import { childLimits } from './limits.ts';
import { publicConfigSchema } from '@mini-harness/plugin-api/config-schema';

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
