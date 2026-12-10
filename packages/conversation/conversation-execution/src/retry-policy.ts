import type { Context } from 'mini-harness/cordis';
import type { ModelFailure } from '@mini-harness/llm/request';
import { scopeTarget } from '@mini-harness/plugin-api/scopes';

/** Shared inside Conversation Execution; other features use its service. */
export function retryPolicy(scope: Context, sessionId: string, ownerSignal = scope.fiber.signal) {
  return async (failure: ModelFailure) => {
    const { signal: callerSignal, ...input } = failure;
    const signal = AbortSignal.any([callerSignal, scope.fiber.signal, ownerSignal]);
    signal.throwIfAborted();
    for (const { context, callback } of scope.events.listeners('runs/model-retry', scopeTarget(scope))) {
      const retry = await context.fiber.run((signal) => callback({ ...input, sessionId, signal }), signal);
      signal.throwIfAborted();
      if (retry !== undefined) return retry;
    }
  };
}
