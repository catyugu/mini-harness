import type {
  BranchSelectionInput,
  RevisionInput,
  RunSubmission,
} from '@mini-harness/conversation-execution/api';
import type {
  QueueEntry,
  LiveRecord,
  RunHistory,
  RunInfo,
} from '@mini-harness/conversation-execution/stream';

export interface PartialReply {
  /** While this identity is unchanged, partial only grows by appending text. */
  partialId: symbol;
  partial: string;
}

export type HistorySnapshot =
  | { state: 'unselected' | 'loading'; data?: never; error?: never }
  | { state: 'failed'; data?: never; error: string }
  | { state: 'ready'; data: Readonly<RunHistory>; error?: string };

export interface RunProjectionState {
  history: HistorySnapshot;
  run: RunInfo | undefined;
  records: readonly Readonly<LiveRecord>[];
  queue: readonly QueueEntry[];
  activity: 'idle' | 'cancelling' | 'reconnecting';
  /** The selected session has an unconfirmed input or branch change. */
  mutating: boolean;
  connectionError: string | undefined;
}

export interface RunProjection {
  get(): Readonly<RunProjectionState>;
  running(): boolean;
  subscribe(listener: () => void, signal?: AbortSignal): () => void;
  getPartial(): Readonly<PartialReply>;
  subscribePartial(listener: () => void): () => void;
  refresh(): Promise<boolean>;
  submit(id: string, input: RunSubmission & { target: NonNullable<RunSubmission['target']> }): Promise<void>;
  revise(id: string, input: RevisionInput): Promise<RunInfo>;
  selectBranch(id: string, input: BranchSelectionInput): Promise<void>;
  cancel(): Promise<void>;
  /** Omit the item ID to clear the queue. */
  cancelQueue(id?: string): Promise<void>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniRunProjection: RunProjection;
  }
}
