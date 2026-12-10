import { Type } from 'typebox';
import { publicConfigSchema } from '@mini-harness/plugin-api/config-schema';
import { defaultContextSettings } from './state.ts';

const fields = {
  autoCompact: Type.Boolean({ default: defaultContextSettings.autoCompact }),
  triggerRatio: Type.Number({
    default: defaultContextSettings.triggerRatio,
    exclusiveMinimum: 0,
    exclusiveMaximum: 1,
  }),
  targetRatio: Type.Number({
    default: defaultContextSettings.targetRatio,
    exclusiveMinimum: 0,
    exclusiveMaximum: 1,
  }),
  retainRatio: Type.Number({
    default: defaultContextSettings.retainRatio,
    exclusiveMinimum: 0,
    exclusiveMaximum: 1,
  }),
  summaryModel: Type.Union(
    [
      Type.Null(),
      Type.Object(
        {
          provider: Type.String({ minLength: 1, maxLength: 160 }),
          id: Type.String({ minLength: 1, maxLength: 160 }),
        },
        { additionalProperties: false },
      ),
    ],
    { default: defaultContextSettings.summaryModel },
  ),
};

export const ConfigSchema = publicConfigSchema(Type.Object(fields, { additionalProperties: false }));
