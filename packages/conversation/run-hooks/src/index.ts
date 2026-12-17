import type { InputSource, PreparedMessage } from '@mini-harness/input/shared';
import type {
  ModelChoice,
  NativeUserMessage,
  NativeToolMessage,
  NativeMessage,
  LlmRequest,
} from '@mini-harness/llm';
import type { Context } from '@mini-harness/cordis';
import { entryFiber } from '@mini-harness/cordis-loader';

export type Transform<Value, Input> = (
  value: Value,
  context: Input,
) => Value | undefined | Promise<Value | undefined>;

type Listener<Value, Input> = { context: Context; callback: Transform<Value, Input> };

async function invoke<Value, Input extends { signal: AbortSignal }>(
  { context, callback }: Listener<Value, Input>,
  value: Value,
  input: Input,
): Promise<Value | undefined> {
  const { signal, ...data } = input;
  signal.throwIfAborted();
  try {
    const result = await context.fiber.run((signal) => callback(value, { ...data, signal } as Input), signal);
    signal.throwIfAborted();
    return result;
  } catch (error) {
    signal.throwIfAborted();
    const instanceId = entryFiber(context)?.entry?.options.id ?? 'fiber:' + context.fiber.uid;
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error('Plugin ' + instanceId + ' could not prepare transformed data: ' + reason, {
      cause: error,
    });
  }
}

export async function applyTransforms<Value, Input extends { signal: AbortSignal }>(
  hooks: Listener<Value, Input>[],
  value: Value,
  input: Input,
): Promise<Value> {
  for (const hook of hooks) {
    const result = await invoke(hook, value, input);
    if (result !== undefined) value = result;
  }
  input.signal.throwIfAborted();
  return value;
}

export async function recoverRequest<Value, Input extends { signal: AbortSignal }>(
  hooks: Listener<Value, Input>[],
  value: Value,
  input: Input,
): Promise<Value | undefined> {
  for (const hook of hooks) {
    const result = await invoke(hook, value, input);
    if (result !== undefined) return result;
  }
  input.signal.throwIfAborted();
}

export interface StepContext {
  readonly model: LlmRequest['model'];
  readonly turn: number;
  readonly signal: AbortSignal;
  readonly sessionId: string;
  readonly cwd: string;
}

export interface ProjectedMessage {
  readonly message: NativeMessage;
  /** Keep the source when rewriting a message; omit it for synthetic input. */
  readonly entryId?: string;
}

type MessageProjection = Transform<readonly ProjectedMessage[], StepContext>;

export interface InputContext {
  readonly sessionId: string;
  readonly cwd: string;
  readonly model: Readonly<ModelChoice>;
  readonly source: InputSource;
  readonly original: PreparedMessage;
  readonly signal: AbortSignal;
}

type InputPreparation = Transform<NativeUserMessage['content'], InputContext>;

interface ToolResultContext extends StepContext {
  readonly callId: string;
  readonly tool: string;
}

type ToolResultTransform = Transform<NativeToolMessage['content'], ToolResultContext>;

declare module '@mini-harness/cordis' {
  interface Events {
    'runs/tool-result': ToolResultTransform;
    'runs/prepare-input': InputPreparation;
    /** Repeatable message projection, including ephemeral message contributions. */
    'runs/project-messages': MessageProjection;
  }
}
