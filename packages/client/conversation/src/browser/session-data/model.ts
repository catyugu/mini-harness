import type { Context } from 'mini-harness/cordis';
import {
  applySessionEvent,
  isRunning,
  type SessionEvent,
  type SessionSnapshot,
} from '@mini-harness/conversation/stream';
import { remoteCall, stream } from '@mini-harness/ui-runtime/remote';
import { RemoteError, wait } from '@mini-harness/ui-runtime/http';
import { executionEndpoints as execution } from '@mini-harness/conversation/endpoints';
import { conversationEndpoints as conversation } from '@mini-harness/conversation/endpoints';
import type { RevisionTarget, RunSubmission } from '@mini-harness/conversation/api';
import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import type { ClientSession, SessionState } from './api.ts';
import { createNotifier } from '@mini-harness/ui-runtime/observable';

export function createSession(
  ctx: Context,
  id: string,
  signal: AbortSignal,
  commands: Map<string, { key: string; messageId: string }>,
): ClientSession {
  const commandKey = 'session:' + id;
  const changes = createNotifier(signal, (error) => ctx.logger.error(error));
  let state: SessionState = {
    data: undefined,
    partialId: Symbol(),
    connection: 'loading',
    operation: undefined,
    error: undefined,
  };
  let frame: number | undefined;
  function publish() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    changes.notify();
  }
  function update(patch: Partial<SessionState>, streaming = false) {
    if (signal.aborted) return;
    state = { ...state, ...patch };
    if (streaming) frame ??= requestAnimationFrame(publish);
    else publish();
  }
  signal.addEventListener(
    'abort',
    () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
    },
    { once: true },
  );

  function accept(data: SessionSnapshot, event?: SessionEvent) {
    const reset =
      !event ||
      event.type === 'snapshot' ||
      event.type === 'assistant-start' ||
      data.run?.id !== state.data?.run?.id ||
      !data.partial;
    update(
      { data, error: undefined, connection: 'connected', partialId: reset ? Symbol() : state.partialId },
      event?.type === 'delta' || event?.type === 'record-update',
    );
  }

  const ready = new Promise<void>((resolve) => {
    void ctx.fiber
      .run(async () => {
        let baseline = true;
        let retries = 0;
        while (!signal.aborted) {
          try {
            if (baseline) {
              const snapshot = await remoteCall(ctx, conversation.snapshot, { id }, signal);
              signal.throwIfAborted();
              accept(snapshot);
              resolve();
              baseline = false;
            }
            const data = state.data;
            if (!data) throw new Error('Session subscription requires a snapshot');
            for await (const event of stream(
              conversation.events,
              { id, epoch: data.epoch, after: data.sequence },
              signal,
              () => {
                signal.throwIfAborted();
                update({ connection: 'connected', error: undefined });
              },
            )) {
              signal.throwIfAborted();
              const current = state.data!;
              if (event.epoch === current.epoch && event.sequence <= current.sequence) continue;
              if (
                event.type !== 'snapshot' &&
                (event.epoch !== current.epoch || event.sequence !== current.sequence + 1)
              ) {
                baseline = true;
                break;
              }
              accept(applySessionEvent(current, event), event);
              retries = 0;
            }
            if (baseline) continue;
            throw new RemoteError('network_error', 'Conversation event stream disconnected.', 0);
          } catch (error) {
            if (signal.aborted) break;
            update({ connection: 'reconnecting', error });
            resolve();
            if (error instanceof RemoteError && (error.status === 401 || error.status === 404)) break;
          }
          await wait(Math.min(5000, 500 * ++retries), signal);
        }
      }, signal)
      .catch((error) => {
        if (!signal.aborted) update({ connection: 'reconnecting', error });
      })
      .finally(resolve);
  });

  async function mutate<T>(operation: NonNullable<SessionState['operation']>, action: () => Promise<T>) {
    signal.throwIfAborted();
    if (state.operation) throw new Error('Wait for the current conversation operation to finish.');
    const command = new AbortController();
    ctx.miniSessions.acquire(id, command.signal);
    update({ operation });
    try {
      return await ctx.fiber.run(action, signal);
    } finally {
      update({ operation: undefined });
      command.abort();
    }
  }

  async function admit(input: Omit<RunSubmission, 'target'>, revision?: RevisionTarget) {
    return mutate(revision ? 'revise' : 'submit', async () => {
      if (!state.data) await ready;
      signal.throwIfAborted();
      const data = state.data;
      if (!data) throw new Error('Conversation history is not available.');
      const key = JSON.stringify([revision, input]);
      let pending = commands.get(commandKey);
      if (key !== pending?.key) {
        pending = { key, messageId: input.messageId ?? crypto.randomUUID() };
        commands.set(commandKey, pending);
      }
      const messageId = pending.messageId;
      const target = data.run && isRunning(data.run) ? { runId: data.run.id } : { leafId: data.leafId };
      const receipt = await (revision
        ? remoteCall(ctx, execution.revise, { id, ...input, ...revision, messageId }, signal)
        : remoteCall(ctx, execution.submit, { id, ...input, target, messageId }, signal));
      if (commands.get(commandKey) === pending) commands.delete(commandKey);
      return receipt;
    });
  }

  return {
    id,
    signal,
    getSnapshot: () => state,
    subscribe: changes.subscribe,
    submit: admit,
    async retry(options: ModelOptions = {}) {
      const data = state.data;
      const run = data?.run;
      if (!data || !run || run.state !== 'failed' || !run.retryable || state.operation === 'retry') return;
      await mutate('retry', () =>
        remoteCall(
          ctx,
          execution.retry,
          { id, run: run.id, expectedLeafId: data.leafId, ...options },
          signal,
        ),
      );
    },
    async cancel() {
      const run = state.data?.run;
      if (!run || !isRunning(run) || state.operation === 'cancel') return;
      await mutate('cancel', () => remoteCall(ctx, execution.cancel, { id, run: run.id }, signal));
    },
    async cancelQueue(item) {
      await mutate('queue', () =>
        item === undefined
          ? remoteCall(ctx, execution.discardQueue, { id }, signal)
          : remoteCall(ctx, execution.discardInput, { id, item }, signal),
      );
    },
    fork: (sourceEntryId) =>
      mutate('fork', async () => {
        const fork = await remoteCall(ctx, execution.fork, { id, sourceEntryId }, signal);
        await ctx.miniSessions.refresh(fork.id);
        return fork;
      }),
  };
}
