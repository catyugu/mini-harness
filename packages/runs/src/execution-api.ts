import type { Context } from 'mini-harness/cordis';
import type { ImageInput, MessageOrigin, PreparedMessage } from '@mini-harness/input/message';
import type { ModelSelection, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import type { SessionRecord } from '@mini-harness/sessions/identity';
import type { TaskContext } from '@mini-harness/tasks/api';
import type { MessageMode } from './shared/queue.ts';
import type { RunStreamEvent } from './shared/stream.ts';
export { displayMessage } from '@mini-harness/sessions/projection';
export { projectTranscript } from './transcript.ts';

export interface InboxItem {
  id: string;
  mode: MessageMode;
  origin?: MessageOrigin;
  resume?: true;
  text: string;
  images: ImageInput[];
  input?: PreparedMessage;
  model?: ModelSelection;
  thinkingLevel?: ThinkingLevel | null;
}

export interface RunInbox {
  hasValid(mode: MessageMode, validate: (item: InboxItem) => unknown): boolean;
  /** The callback commits the message and its delivery ID in one durable record. */
  deliver<T>(
    modes: readonly MessageMode[],
    signal: AbortSignal,
    prepare: (item: InboxItem) => Promise<T>,
    commit: (item: InboxItem, prepared: T) => Promise<void>,
    requireInput?: boolean,
  ): Promise<boolean>;
}

export interface RunExecutionInput {
  signal: AbortSignal;
  task: TaskContext;
  inbox: RunInbox;
  emit(event: RunStreamEvent): void | Promise<void>;
  revision?: Pick<InboxItem, 'text' | 'images' | 'input' | 'model' | 'thinkingLevel'> & {
    parentId: string | null;
    expectedLeafId: string | null;
  };
}

export interface RunExecution {
  execute(ctx: Context, session: SessionRecord, input: RunExecutionInput): Promise<string>;
  checkImages?(
    ctx: Context,
    session: SessionRecord,
    input: Pick<InboxItem, 'mode' | 'origin' | 'model' | 'thinkingLevel'>,
    count: number,
  ): void;
  beforeTask?(sessionId: string): void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessRunExecution: RunExecution;
  }
}
