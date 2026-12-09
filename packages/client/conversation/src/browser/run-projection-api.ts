import type {
  BranchSelectionInput,
  RevisionInput,
  RunSubmission,
} from '@mini-harness/conversation-execution/stream';
import type {
  QueueEntry,
  RunActivity,
  RunHistory,
  RunInfo,
} from '@mini-harness/conversation-execution/stream';

export interface RunProjectionState extends RunActivity {
  /** While this identity is unchanged, partial only grows by appending text. */
  partialId: symbol;
  history: Readonly<RunHistory> | undefined;
  run: RunInfo | undefined;
  queue: readonly QueueEntry[];
  status: 'idle' | 'loading' | 'cancelling' | 'reconnecting';
  /** The selected session has an unconfirmed input or branch change. */
  mutating: boolean;
  loadError: string | undefined;
  connectionError: string | undefined;
}

export interface RunProjection {
  get(): Readonly<RunProjectionState>;
  running(): boolean;
  subscribe(
    parts: readonly (keyof RunProjectionState)[],
    listener: () => void,
    signal?: AbortSignal,
  ): () => void;
  refresh(): Promise<boolean>;
  submit(id: string, input: RunSubmission & { target: NonNullable<RunSubmission['target']> }): Promise<void>;
  revise(id: string, input: RevisionInput): Promise<RunInfo>;
  retry(id: string, runId: string, expectedLeafId: string | null): Promise<void>;
  selectBranch(id: string, input: BranchSelectionInput): Promise<void>;
  cancel(): Promise<void>;
  cancelQueue(id?: string): Promise<void> | undefined;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniRunProjection: RunProjection;
  }
}
