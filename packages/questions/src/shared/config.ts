import { Type } from 'typebox';
import { waitSeconds } from './questions.ts';
import { publicConfigSchema } from '@mini-harness/plugin-api/config-schema';

export const ConfigSchema = publicConfigSchema(
  Type.Object({ waitSeconds: Type.Integer(waitSeconds) }, { additionalProperties: false }),
);
