import { Type } from '@catyugu/mini-harness/endpoint';
import { publicConfigSchema } from '@catyugu/mini-harness/config-schema';
export const ConfigSchema = publicConfigSchema(
  Type.Object(
    { mode: Type.Enum(['read-only', 'standard'], { default: 'read-only' }) },
    { additionalProperties: false },
  ),
);
