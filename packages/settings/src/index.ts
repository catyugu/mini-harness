import { endpoint, Type } from '@mini-harness/transport/endpoint';
import { BrowserProfileSchema } from '@mini-harness/transport/client-bootstrap';
import { publicConfigSchema } from '@mini-harness/plugin-api/config-schema';

export const patchSettings = endpoint({
  method: 'PATCH',
  path: '/api/settings',
  input: Type.Object({ patches: Type.Array(Type.Unknown()) }),
  output: BrowserProfileSchema,
});

export const LocaleConfigSchema = publicConfigSchema(
  Type.Object(
    {
      preference: Type.Optional(Type.Union([Type.Literal('en'), Type.Literal('zh')])),
    },
    { additionalProperties: false },
  ),
);
