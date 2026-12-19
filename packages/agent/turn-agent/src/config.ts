import { Type } from 'typebox';
import { publicConfigSchema } from '@mini-harness/config-schema';

export const turnLimit = { minimum: 1, maximum: 8192, default: 400 };

export const ConfigSchema = publicConfigSchema(
  Type.Object({ maxTurns: Type.Integer(turnLimit) }, { additionalProperties: false }),
);
