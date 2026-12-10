import type { Static } from 'typebox';
import type { ConfigSchema } from './config.ts';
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
