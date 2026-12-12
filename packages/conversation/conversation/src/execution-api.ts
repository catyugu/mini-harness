import type { Context } from '@catyugu/mini-harness/cordis';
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

export interface PreparedDelivery {
  content: NativeUserMessage['content'];
  selection?: ResolvedModelOptions;
}

/** Return prepared content or a reason the input cannot be delivered. */
export type PrepareDelivery = (
  item: PreparedInput,
  target: { mode: MessageMode; leafId: string | null },
) => Promise<PreparedDelivery | string>;

export interface RunExecutionInput {
  task: TaskContext;
  /** Admit initial work once, then drain Steer and plugin events at a complete execution boundary. */
  advance(options?: {
    prepare?: PrepareDelivery;
    selectEvents?: (options: ModelOptions) => ResolvedModelOptions;
  }): Promise<boolean>;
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
  /** Pure admission checks; delivery transforms run only at an execution boundary. */
  validateInput?(
    ctx: Context,
    input: PreparedInput,
    previous: ResolvedModelOptions | undefined,
  ): string | undefined;
  execute(ctx: Context, sessionId: string, input: RunExecutionInput): Promise<void>;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessRunExecution: RunExecution;
    /** Available only inside a live conversation Run. */
    harnessRunRecords: RecordPublisher;
  }
}
