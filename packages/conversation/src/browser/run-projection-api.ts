import type { QueueEntry } from '@mini-harness/conversation-execution/queue';
import type { RunInfo } from '@mini-harness/conversation-execution/run-state';
import type { RunActivity, RunHistory } from '@mini-harness/conversation-execution/stream';

export interface RunProjectionState extends RunActivity {
  history?: Readonly<RunHistory>;
  run?: RunInfo;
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
