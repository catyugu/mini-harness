import { Type } from 'typebox';
import { publicConfigSchema } from '@mini-harness/plugin-api/config-schema';

export const ConfigSchema = publicConfigSchema(
  Type.Object(
    {
      appearance: Type.Union([Type.Literal('system'), Type.Literal('light'), Type.Literal('dark')], {
        default: 'system',
      }),
    },
    { additionalProperties: false },
  ),
);
