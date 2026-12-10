import { Type } from 'mini-harness/endpoint';
import { publicConfigSchema } from 'mini-harness/config-schema';
export const ConfigSchema = publicConfigSchema(
  Type.Object(
    { mode: Type.Enum(['read-only', 'standard'], { default: 'read-only' }) },
    { additionalProperties: false },
  ),
);
