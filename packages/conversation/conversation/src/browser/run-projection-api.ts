import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import type {
  BranchSelectionInput,
  RevisionInput,
  RunSubmission,
} from '@mini-harness/conversation-execution/api';
import type {
  QueueEntry,
  RunActivity,
  RunHistory,
  RunInfo,
} from '@mini-harness/conversation-execution/stream';

export interface RunProjectionState extends RunActivity {
  /** While this identity is unchanged, partial only grows by appending text. */
  partialId: symbol;
  history?: Readonly<RunHistory>;
  run?: RunInfo;
  queue: readonly QueueEntry[];
  status: 'idle' | 'loading' | 'cancelling' | 'reconnecting';
  /** The selected session has an unconfirmed input or branch change. */
  mutating: boolean;
  loadError?: string;
  connectionError?: string;
}

export interface RunProjection {
  get(): Readonly<RunProjectionState>;
  running(): boolean;
  subscribe(parts: readonly (keyof RunProjectionState)[], listener: () => void, signal: AbortSignal): void;
  refresh(): Promise<boolean>;
  submit(id: string, input: RunSubmission & { target: NonNullable<RunSubmission['target']> }): Promise<void>;
  revise(id: string, input: RevisionInput): Promise<RunInfo>;
  selectBranch(id: string, input: BranchSelectionInput): Promise<void>;
  cancel(): Promise<void>;
  retryQueue(id: string, options: ModelOptions): Promise<void> | undefined;
  cancelQueue(id?: string): Promise<void> | undefined;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniRunProjection: RunProjection;
  }
}
