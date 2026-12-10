import { Type } from 'typebox';
import { approvalTimeout } from './approval.ts';
import { publicConfigSchema } from '@mini-harness/plugin-api/config-schema';

export const ConfigSchema = publicConfigSchema(
  Type.Object(
    {
      defaultMode: Type.Union([Type.Literal('standard'), Type.Literal('automatic')], { default: 'standard' }),
      timeoutMs: Type.Integer(approvalTimeout),
    },
    { additionalProperties: false },
  ),
);
