import type { InputMeasurement } from '@mini-harness/llm/api';
import type { ModelChoice } from '@mini-harness/llm/vocabulary';

export interface ContextSettings {
  autoCompact: boolean;
  triggerRatio: number;
  targetRatio: number;
  retainRatio: number;
  summaryModel: ModelChoice | null;
}

export const defaultContextSettings: Readonly<ContextSettings> = {
  autoCompact: true,
  triggerRatio: 0.8,
  targetRatio: 0.6,
  retainRatio: 0.16,
  summaryModel: null,
};

export function ratioIssue({ retainRatio, targetRatio, triggerRatio }: ContextSettings) {
  if (!(0 < retainRatio && retainRatio < targetRatio && targetRatio < triggerRatio && triggerRatio < 1))
    return 'Use 0 < retain < target < trigger < 100%.';
}

export interface ContextOccupancy extends Omit<InputMeasurement, 'uncalibratedTokens'> {
  model: ModelChoice;
  total: number;
}

export interface TokenTotals {
  input: number;
  cacheRead: number;
  cacheWrite?: number;
  output: number;
}

export interface ContextState {
  settings: ContextSettings;
  customized: boolean;
  occupancy?: ContextOccupancy;
  compacting?: 'manual';
  turns: number;
  steps: number;
  modelMs?: number;
  toolMs?: number;
  ttftMs?: number;
  tokensPerSecond?: number;
  usage?: TokenTotals;
  assistantUsage: Record<string, TokenTotals>;
}
