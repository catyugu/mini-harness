import { setTimeout as sleep } from 'node:timers/promises';
import { ModelStreamError, validateNativeMessage, validateRequestSnapshot } from './api.ts';
import type {
  ModelBinding,
  LlmRequest,
  ModelAttemptMetrics,
  ModelErrorKind,
  ModelRequestSnapshot,
  NativeAssistantMessage,
} from './api.ts';

/** Open a request version and optionally observe each settled stream attempt of that version. */
export type ModelRequestLifecycle = (
  snapshot: ModelRequestSnapshot,
  toolCallIds: ReadonlySet<string>,
) => ((metrics: ModelAttemptMetrics) => void) | undefined;

export interface ModelFailure {
  readonly model: Readonly<LlmRequest['model']>;
  readonly attempt: number;
  readonly error: string;
  readonly kind?: ModelErrorKind;
  readonly signal: AbortSignal;
}

function failedMessage(
  { model, signal }: LlmRequest,
  error: unknown,
  partial = '',
  errorKind?: ModelErrorKind,
): NativeAssistantMessage {
  return {
    role: 'assistant',
    content: partial ? [{ type: 'text', text: partial }] : [],
    timestamp: Date.now(),
    provider: model.provider,
    model: model.id,
    stopReason: signal.aborted ? 'aborted' : 'error',
    errorMessage: error instanceof Error ? error.message : String(error),
    ...(!signal.aborted && errorKind ? { errorKind } : {}),
  };
}

export async function requestModel(
  llm: Pick<ModelBinding, 'stream'>,
  request: LlmRequest,
  options: {
    onRequest?: ModelRequestLifecycle;
    recover?(request: ModelRequestSnapshot, failure: ModelFailure): Promise<ModelRequestSnapshot | undefined>;
    delta?(text: string): void;
    thinking?(text: string): void;
    retry?(failure: ModelFailure): number | undefined | Promise<number | undefined>;
  },
): Promise<NativeAssistantMessage> {
  const { signal, ...initial } = request;
  function openVersion(snapshot: ModelRequestSnapshot) {
    const toolCallIds = validateRequestSnapshot(snapshot);
    return options.onRequest?.(snapshot, toolCallIds);
  }

  if (signal.aborted) return failedMessage(request, signal.reason);
  let snapshot = initial;
  let recordAttempt = openVersion(snapshot);
  for (let attempt = 1; ; attempt++) {
    if (signal.aborted) return failedMessage(request, signal.reason);
    const { model } = request;
    const started = performance.now();
    let firstTokenMs: number | undefined;
    let message: NativeAssistantMessage | undefined;
    let streamed = false,
      partial = '',
      thinking = '';
    try {
      await llm.stream(request, (event) => {
        if (event.type === 'done') message = event.message;
        else {
          signal.throwIfAborted();
          streamed = true;
          firstTokenMs ??= performance.now() - started;
          if (event.type === 'text-delta') {
            partial += event.text;
            options.delta?.(event.text);
          } else if (event.type === 'thinking-delta') {
            thinking += event.text;
            options.thinking?.(event.text);
          }
        }
      });
      if (!message) throw new Error('The model stream ended without a final message');
      validateNativeMessage(message);
    } catch (error) {
      message = {
        ...failedMessage(request, error, partial, error instanceof ModelStreamError ? error.kind : undefined),
        ...(thinking && {
          content: [
            { type: 'thinking' as const, thinking },
            ...(partial ? [{ type: 'text' as const, text: partial }] : []),
          ],
        }),
        ...(message?.usage ? { usage: message.usage } : {}),
      };
    }
    recordAttempt?.({
      elapsedMs: performance.now() - started,
      ...(firstTokenMs === undefined ? {} : { firstTokenMs }),
      ...(message.usage ? { usage: message.usage } : {}),
    });
    if (message.stopReason !== 'error' || streamed || message.content.length || signal.aborted)
      return message;
    if (attempt >= 3) return message;
    const failure: ModelFailure = {
      model,
      attempt,
      signal,
      error: message.errorMessage || 'Model request failed',
      ...(message.errorKind ? { kind: message.errorKind } : {}),
    };
    if (failure.kind && failure.kind !== 'transient') {
      const next = await options.recover?.(snapshot, failure);
      if (!next) return message;
      snapshot = next;
      request = { ...snapshot, signal };
      if (signal.aborted) return failedMessage(request, signal.reason);
      recordAttempt = openVersion(snapshot);
      continue;
    }
    try {
      const custom = await options.retry?.(failure);
      const delay = custom ?? (message.errorKind === 'transient' ? 250 * 2 ** (attempt - 1) : undefined);
      if (delay === undefined) return message;
      if (!Number.isSafeInteger(delay) || delay < 0 || delay > 2_147_483_647)
        throw new Error('Invalid model retry delay');
      if (delay) await sleep(delay, undefined, { signal });
    } catch (error) {
      return failedMessage(request, error);
    }
  }
}
