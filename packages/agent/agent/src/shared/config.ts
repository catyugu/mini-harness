import { Type } from 'typebox';
import { turnLimit } from './limits.ts';
import { publicConfigSchema } from '@mini-harness/plugin-api/config-schema';

export const ConfigSchema = publicConfigSchema(
  Type.Object({ maxTurns: Type.Integer(turnLimit) }, { additionalProperties: false }),
);
