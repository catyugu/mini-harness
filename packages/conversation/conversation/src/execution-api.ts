import type { Context } from '@mini-harness/cordis';
import type { MessageOrigin, PreparedMessage } from '@mini-harness/input';
import type { ModelOptions, ResolvedModelOptions } from '@mini-harness/llm';
import type { ResolvedTool, ToolExecutionFact } from '@mini-harness/tools';
import type { TaskContext } from '@mini-harness/tasks';
import type { SessionEvent } from './session-events.ts';
import type { AssistantStreamEvent, MessageMode } from './shared/stream.ts';
import type { NativeAssistantMessage, NativeToolMessage, NativeUserMessage } from '@mini-harness/llm';

export interface PreparedInput extends ModelOptions {
  text: string;
  imageCount: number;
  resources?: readonly string[];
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
    selectEvents?: (events: readonly SessionEvent[]) => ResolvedModelOptions;
  }): Promise<boolean>;
  /** Commit the assistant message with synchronous, owner-bound record contributions. */
  assistant(message: NativeAssistantMessage, observe?: () => void): void;
  /** Bind a committed assistant call to its selected tool before execution. */
  bindToolExecution(
    id: string,
    tool: ResolvedTool | undefined,
  ): (
    fact: ToolExecutionFact,
    signal: AbortSignal,
    transform?: (content: NativeToolMessage['content']) => Promise<NativeToolMessage['content']>,
  ) => Promise<void>;
  /** Stream an assistant draft. Publish plugin records through the scope. */
  emit(event: AssistantStreamEvent): void;
}

export interface RunExecution {
  /** Pure admission checks; delivery transforms run only at an execution boundary. */
  validateInput?(
    ctx: Context,
    input: PreparedInput | SessionEvent,
    previous: ResolvedModelOptions | undefined,
  ): string | undefined;
  execute(ctx: Context, sessionId: string, input: RunExecutionInput): Promise<void>;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessRunExecution: RunExecution;
  }
}
