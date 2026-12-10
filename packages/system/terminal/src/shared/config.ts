import { Type } from 'typebox';
import { defaultShell, shellIds } from './dialects.ts';
import { shellLimits } from './limits.ts';
import { publicConfigSchema } from '@mini-harness/plugin-api/config-schema';

export const ConfigSchema = publicConfigSchema(
  Type.Object(
    {
      shell: Type.Enum([defaultShell, ...shellIds], { type: 'string', default: defaultShell }),
      executables: Type.Optional(
        Type.Partial(
          Type.Object(Object.fromEntries(shellIds.map((id) => [id, Type.String({ minLength: 1 })]))),
        ),
      ),
      timeoutMs: Type.Integer(shellLimits.timeoutMs),
      maxOutputBytes: Type.Integer(shellLimits.maxOutputBytes),
    },
    { additionalProperties: false },
  ),
);
