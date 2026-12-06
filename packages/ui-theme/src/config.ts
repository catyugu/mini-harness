import { defineConfig } from '@mini-harness/plugin-api/configuration';
import { Type } from 'typebox';

export default defineConfig(
  Type.Object(
    {
      appearance: Type.Union([Type.Literal('system'), Type.Literal('light'), Type.Literal('dark')], {
        default: 'system',
      }),
    },
    { additionalProperties: false },
  ),
);
