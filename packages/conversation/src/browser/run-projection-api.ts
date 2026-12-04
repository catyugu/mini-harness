import type { RunInfo } from '@mini-harness/runs/run-state';
import type { LiveRecord, RunHistory, ToolProgress } from '@mini-harness/runs/stream';
import type { QueueEntry } from '@mini-harness/runs/queue';

export interface RunProjectionState {
  history?: Readonly<RunHistory>;
  run?: RunInfo;
  partial: string;
  tools: readonly ToolProgress[];
  records: readonly LiveRecord[];
  queue: readonly QueueEntry[];
  status: 'idle' | 'loading' | 'cancelling' | 'reconnecting';
  loadError?: string;
  connectionError?: string;
}

export interface RunProjection {
  get(): Readonly<RunProjectionState>;
  running(): boolean;
  subscribe(parts: readonly (keyof RunProjectionState)[], listener: () => void, signal: AbortSignal): void;
  refresh(): Promise<boolean>;
  cancel(): Promise<void>;
  cancelQueue(id?: string): Promise<void> | undefined;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniRunProjection: RunProjection;
  }
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.run-summary': { kind: 'list' };
  }
}
