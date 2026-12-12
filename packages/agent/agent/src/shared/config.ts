import { Type } from 'typebox';
import { publicConfigSchema } from '@mini-harness/plugin-api/config-schema';

export const turnLimit = { minimum: 1, maximum: 1024, default: 128 };

export const ConfigSchema = publicConfigSchema(
  Type.Object({ maxTurns: Type.Integer(turnLimit) }, { additionalProperties: false }),
);
