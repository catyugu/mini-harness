import type { Context } from 'mini-harness/cordis';
import type { MessageOrigin, PreparedMessage } from '@mini-harness/input/message';
import type { ImagePart, ModelOptions, ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
import type { TaskContext } from '@mini-harness/tasks/api';
import type { AssistantStreamEvent, MessageMode } from './shared/stream.ts';
import type { NativeAssistantMessage, NativeToolMessage, NativeUserMessage } from '@mini-harness/llm/api';
import type { RecordPresentation, RecordPublisher } from '@mini-harness/sessions/display-record';

export interface PreparedInput extends ModelOptions {
  text: string;
  images: readonly ImagePart[];
  original: PreparedMessage;
  origin: MessageOrigin;
}

type PendingMode = Exclude<MessageMode, 'queue'>;

export interface PreparedDelivery {
  content: NativeUserMessage['content'];
  selection?: ResolvedModelOptions;
}

/** Return prepared content or a reason the input cannot be delivered. */
export type PrepareDelivery = (
  item: PreparedInput,
  mode?: MessageMode,
) => Promise<PreparedDelivery | string>;

export interface RunExecutionInput {
  task: TaskContext;
  /** Defined only while starting a revision. Null denotes the start of the branch. */
  revisionParentId?: string | null;
  /** Check returns a failure reason, or undefined for a deliverable steering input. */
  checkSteering(check: (item: PreparedInput) => string | undefined): boolean;
  /** Deliver the next input, or pass a mode to drain that mode at an execution boundary. */
  deliver(options?: { mode?: PendingMode; prepare?: PrepareDelivery }): Promise<PreparedInput | undefined>;
  assistant(message: NativeAssistantMessage, displays?: readonly RecordPresentation[]): void;
  toolResult(
    result:
      | NativeToolMessage
      | { executionId: string; content: NativeToolMessage['content']; state?: 'error' | 'cancelled' },
  ): void;
  /** Stream an assistant draft. Publish plugin records through the scope. */
  emit(event: AssistantStreamEvent): void;
}

export interface RunExecution {
  readonly provider: Context;
  execute(ctx: Context, sessionId: string, input: RunExecutionInput): Promise<void>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessRunExecution: RunExecution;
    /** Available only inside a live conversation Run. */
    harnessRunRecords: RecordPublisher;
  }
}
