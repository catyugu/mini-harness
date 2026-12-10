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
import type { RevisionInput, RunSubmission } from '@mini-harness/conversation/api';
import type { ClientSession, SessionState } from './api.ts';

export function createSession(ctx: Context, id: string, signal: AbortSignal): ClientSession {
  const listeners = new Set<() => void>();
  let state: SessionState = {
    data: undefined,
    partialId: Symbol(),
    connection: 'loading',
    operation: undefined,
    error: undefined,
  };
  let connection: AbortController | undefined;
  let pending: { key: string; messageId: string } | undefined;

  let frame: number | undefined;
  function publish() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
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
      listeners.clear();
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

  function refresh(): Promise<boolean> {
    signal.throwIfAborted();
    connection?.abort();
    connection = new AbortController();
    const request = AbortSignal.any([signal, connection.signal]);
    return new Promise((ready) => {
      void ctx.fiber
        .run(async () => {
          let baseline = true;
          let retries = 0;
          while (!request.aborted) {
            try {
              if (baseline) {
                const snapshot = await remoteCall(ctx, conversation.snapshot, { id }, request);
                request.throwIfAborted();
                accept(snapshot);
                ready(true);
                baseline = false;
              }
              const data = state.data;
              if (!data) throw new Error('Session subscription requires a snapshot');
              for await (const event of stream(
                conversation.events,
                { id, epoch: data.epoch, after: data.sequence },
                request,
              )) {
                request.throwIfAborted();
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
              if (request.aborted) break;
              update({ connection: 'reconnecting', error });
              ready(false);
              if (error instanceof RemoteError && (error.status === 401 || error.status === 404)) break;
            }
            await wait(Math.min(5000, 500 * ++retries), request);
          }
        }, request)
        .catch((error) => {
          if (!request.aborted) update({ connection: 'reconnecting', error });
        })
        .finally(() => ready(false));
    });
  }

  async function mutate<T>(operation: NonNullable<SessionState['operation']>, action: () => Promise<T>) {
    signal.throwIfAborted();
    if (state.operation) throw new Error('Wait for the current conversation operation to finish.');
    update({ operation });
    try {
      const result = await action();
      return result;
    } finally {
      update({ operation: undefined });
    }
  }

  async function admit(input: Omit<RunSubmission, 'target'> | RevisionInput, revision: boolean) {
    const data = state.data;
    if (!data) throw new Error('Conversation history is not available.');
    const key = JSON.stringify([revision, input]);
    if (key !== pending?.key) pending = { key, messageId: input.messageId ?? crypto.randomUUID() };
    const messageId = pending.messageId;
    const target = data.run && isRunning(data.run) ? { runId: data.run.id } : { leafId: data.leafId };
    const receipt = await mutate(revision ? 'revise' : 'submit', () =>
      revision && 'sourceEntryId' in input
        ? remoteCall(ctx, execution.revise, { id, ...input, messageId }, signal)
        : remoteCall(ctx, execution.submit, { id, ...input, target, messageId }, signal),
    );
    if (pending?.messageId === messageId) pending = undefined;
    return receipt;
  }

  return {
    id,
    signal,
    getSnapshot: () => state,
    subscribe(listener) {
      signal.throwIfAborted();
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh,
    submit: (input) => admit(input, false),
    revise: (input) => admit(input, true),
    async retry() {
      const data = state.data;
      const run = data?.run;
      if (!data || !run || run.state !== 'failed' || !run.retryable) return;
      return mutate('retry', async () => {
        if (run.inputEntryId !== null) {
          await remoteCall(ctx, execution.retry, { id, run: run.id, expectedLeafId: data.leafId }, signal);
          return;
        }
        const input = await remoteCall(ctx, execution.retryInput, { id, run: run.id }, signal);
        if (!input) throw new Error('The failed message is unavailable.');
        if (input.missing.length) return input;
        const { missing: _missing, ...submission } = input;
        await remoteCall(
          ctx,
          execution.submit,
          { id, ...submission, target: { leafId: data.leafId } },
          signal,
        );
      });
    },
    async selectBranch(input) {
      await mutate('branch', () => remoteCall(ctx, execution.selectBranch, { id, ...input }, signal));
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
    history: (leafId, caller) =>
      remoteCall(ctx, conversation.history, { id, leafId: leafId ?? '' }, AbortSignal.any([signal, caller])),
    branches: (caller) => remoteCall(ctx, execution.branches, { id }, AbortSignal.any([signal, caller])),
    fork: (sourceEntryId) => remoteCall(ctx, execution.fork, { id, sourceEntryId }, signal),
  };
}
