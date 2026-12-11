import { Type, type Static } from 'typebox';
import type { ConfigSchema } from './config.ts';
import type { ContextStateSchema } from './endpoints.ts';

export type ContextSettings = Static<typeof ConfigSchema>;
export type ContextState = Static<typeof ContextStateSchema>;
export type ContextOccupancy = NonNullable<ContextState['occupancy']>;
export type TokenTotals = NonNullable<ContextState['usage']>;

/** Manual compaction facts are owned by its actual exclusive-lane task. */
export const CompactionCommandSchema = Type.Union([
  Type.Object({ taskId: Type.String(), state: Type.Literal('running') }),
  Type.Object({ taskId: Type.String(), state: Type.Literal('completed'), compacted: Type.Boolean() }),
  Type.Object({ taskId: Type.String(), state: Type.Enum(['failed', 'cancelled']), error: Type.String() }),
]);
export type CompactionCommand = Static<typeof CompactionCommandSchema>;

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
