import { Type, type Static } from 'typebox';
import { publicConfigSchema } from '@mini-harness/plugin-api/config-schema';
import type { ContextStateSchema } from './endpoints.ts';

export type ContextSettings = Static<typeof ConfigSchema>;
export type ContextState = Static<typeof ContextStateSchema>;
export type ContextOccupancy = NonNullable<ContextState['occupancy']>;
export type TokenTotals = NonNullable<ContextState['usage']>;

export const defaultContextSettings = {
  autoCompact: true,
  triggerRatio: 0.8,
  targetRatio: 0.6,
  retainRatio: 0.16,
  summaryModel: null,
} as const;

export function ratioIssue({ retainRatio, targetRatio, triggerRatio }: ContextSettings) {
  if (!(0 < retainRatio && retainRatio < targetRatio && targetRatio < triggerRatio && triggerRatio < 1))
    return 'Use 0 < retain < target < trigger < 100%.';
}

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
