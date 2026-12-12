import { Type } from 'typebox';
import { defaultShell, shellIds } from './shared/dialects.ts';
import { publicConfigSchema } from '@mini-harness/plugin-api/config-schema';

export const shellLimits = {
  timeoutMs: {
    title: 'Command timeout (ms)',
    description: 'Default command timeout. Agents may override it for individual commands.',
    minimum: 1,
    maximum: 86400000,
    default: 120000,
  },
  maxOutputBytes: {
    title: 'Output limit (bytes)',
    description:
      'Shell: output beyond this limit per stream is saved to a temporary file. Terminal: maximum size of one text snapshot, which also sets the screen history capacity.',
    minimum: 1,
    maximum: 1048576,
    default: 64000,
  },
};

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
