import { Type } from 'typebox';
import { publicConfigSchema } from '@mini-harness/plugin-config';
export const LocaleConfigSchema = publicConfigSchema(
  Type.Object(
    {
      preference: Type.Optional(Type.Union([Type.Literal('en'), Type.Literal('zh')])),
    },
    { additionalProperties: false },
  ),
);
