import { endpoint, Type } from '@mini-harness/transport/endpoint';
import { publicConfigSchema } from '@mini-harness/platform/config';

export const patchSettings = endpoint({
  method: 'PATCH',
  path: '/api/settings',
  input: Type.Object({ patches: Type.Array(Type.Unknown()) }),
  output: Type.Object({}),
});

export const LocaleConfigSchema = publicConfigSchema(
  Type.Object(
    {
      preference: Type.Optional(Type.Union([Type.Literal('en'), Type.Literal('zh')])),
    },
    { additionalProperties: false },
  ),
);
