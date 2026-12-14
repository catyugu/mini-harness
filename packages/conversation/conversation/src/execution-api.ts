import type { Context } from '@mini-harness/cordis';
import type { MessageOrigin, PreparedMessage } from '@mini-harness/input';
import type { ImagePart, ModelOptions, ResolvedModelOptions } from '@mini-harness/llm';
import type { ResolvedTool, ToolExecutionFact } from '@mini-harness/tools';
import type { TaskContext } from '@mini-harness/tasks';
import type { AssistantStreamEvent, MessageMode } from './shared/stream.ts';
import type {
  NativeAssistantMessage,
  NativeToolMessage,
  NativeUserMessage,
  ToolCallPart,
} from '@mini-harness/llm';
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
  /** Bind a committed assistant call to its selected tool before execution. */
  bindToolExecution(
    call: Pick<ToolCallPart, 'id' | 'name'>,
    tool: ResolvedTool | undefined,
  ): (fact: ToolExecutionFact, delivery: 'pending' | 'accepted') => string;
  toolResult(result: {
    executionId: string;
    content: NativeToolMessage['content'];
    state?: 'error' | 'cancelled';
  }): void;
  /** Stream an assistant draft. Publish plugin records through the scope. */
  emit(event: AssistantStreamEvent): void;
}

export interface RunExecution {
  /** Pure admission checks; delivery transforms run only at an execution boundary. */
  validateInput?(
    ctx: Context,
    input: PreparedInput,
    previous: ResolvedModelOptions | undefined,
  ): string | undefined;
  execute(ctx: Context, sessionId: string, input: RunExecutionInput): Promise<void>;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessRunExecution: RunExecution;
    /** Available only inside a live conversation task, including plugin tasks. */
    harnessTaskRecords: { publisher(): RecordPublisher };
  }
}
