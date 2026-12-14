import { Type } from '@catyugu/mini-harness/transport/endpoint';
import { publicConfigSchema } from '@catyugu/mini-harness/platform/config';
export const ConfigSchema = publicConfigSchema(
  Type.Object(
    { mode: Type.Enum(['read-only', 'standard'], { default: 'read-only' }) },
    { additionalProperties: false },
  ),
);
