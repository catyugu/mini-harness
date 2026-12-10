import type { Context } from 'mini-harness/cordis';
import {
  applyActivity,
  isRunning,
  type RunEvent,
  type RunInfo,
  type RunProjection,
} from '@mini-harness/conversation-execution/stream';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { executionEndpoints as execution } from '@mini-harness/conversation-execution/endpoints';
import { conversationEndpoints as conversation } from '@mini-harness/conversation/endpoints';
import { observeRun } from '../run-client.ts';
import type { ClientSession, SessionState } from './api.ts';

const resetPartial = (partial = '') => ({ partial, partialId: Symbol() });

function content({ timeline, leafId, selection, partial, records }: RunProjection) {
  return {
    history: { timeline, leafId, ...(selection === undefined ? {} : { selection }) },
    ...resetPartial(partial),
    records,
  };
}

export function createSession(ctx: Context, id: string, signal: AbortSignal) {
  const listeners = new Set<() => void>();
  let state: SessionState = {
    ...resetPartial(),
    records: [],
    queue: [],
    history: undefined,
    run: undefined,
    status: 'loading',
    mutating: false,
    loadError: undefined,
    connectionError: undefined,
  };
  let baseline = 0;
  let loading: Promise<boolean> | undefined;
  let baselineRequest: AbortController | undefined;
  let following: AbortController | undefined;
  let queueRequest: AbortController | undefined;

  function update(patch: Partial<SessionState>) {
    if (signal.aborted) return;
    const next = { ...state, ...patch };
    if (!Object.keys(patch).some((key) => Reflect.get(next, key) !== Reflect.get(state, key))) return;
    state = next;
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
  }

  signal.addEventListener('abort', () => listeners.clear(), { once: true });

  function accept(event: RunEvent) {
    switch (event.type) {
      case 'branch': {
        const history = state.history;
        if (!history) throw new Error('Session replay requires a history baseline');
        const timeline = [...history.timeline];
        for (const entry of event.entries) {
          const index = timeline.findIndex(({ type, id }) => type === entry.type && id === entry.id);
          timeline.splice(index < 0 ? timeline.length : index, index < 0 ? 0 : 1, entry);
        }
        const activity = applyActivity(state, event);
        const selection = event.selection ?? history.selection;
        update({
          history: { timeline, leafId: event.leafId, ...(selection === undefined ? {} : { selection }) },
          ...activity,
          partialId: state.partial && activity.partial === '' ? Symbol() : state.partialId,
        });
        return;
      }
      case 'snapshot':
        update({ ...content(event), run: event.run });
        return;
      case 'run':
        update({ run: event.run, ...(!isRunning(event.run) ? resetPartial() : {}) });
        return;
      case 'assistant-start':
        update({ ...applyActivity(state, event), partialId: Symbol() });
        return;
      default:
        update(applyActivity(state, event));
    }
  }

  async function follow(run: RunInfo, controller: AbortController) {
    const request = AbortSignal.any([signal, controller.signal]);
    try {
      await observeRun(
        id,
        run,
        request,
        (event) => {
          if (!request.aborted) accept(event);
        },
        (connectionError) => {
          if (request.aborted) return;
          let status = state.status;
          if (status !== 'cancelling') status = connectionError ? 'reconnecting' : 'idle';
          update({ connectionError, status });
        },
      );
    } catch (error) {
      if (!request.aborted) {
        following = undefined;
        update({ connectionError: error, status: 'idle' });
      }
      return;
    }
    if (request.aborted) return;
    following = undefined;
    await refresh();
  }

  async function load() {
    let generation = baseline;
    try {
      while (!signal.aborted) {
        generation = baseline;
        const queue = queueRequest;
        const controller = new AbortController();
        baselineRequest = controller;
        const request = AbortSignal.any([signal, controller.signal]);
        let snapshot;
        try {
          snapshot = await remoteCall(ctx, conversation.snapshot, { id }, request);
        } catch (error) {
          if (controller.signal.aborted && !signal.aborted) continue;
          throw error;
        }
        if (signal.aborted) return { loaded: false, generation };
        // Invalidation during a baseline read supersedes that entire response.
        if (generation !== baseline) continue;
        update({
          ...content(snapshot),
          run: snapshot.run,
          queue: queue === queueRequest ? snapshot.queue : state.queue,
          loadError: undefined,
          connectionError: undefined,
          status: 'idle',
        });
        if (generation !== baseline || signal.aborted) continue;
        const run = snapshot.run;
        if (run && isRunning(run)) {
          const controller = new AbortController();
          following = controller;
          void ctx.fiber
            .run(() => follow(run, controller), signal)
            .catch((error) => {
              if (!signal.aborted) ctx.logger.error(error);
            });
        }
        return { loaded: true, generation };
      }
    } catch (error) {
      if (!signal.aborted) update({ loadError: error, status: 'idle' });
    } finally {
      baselineRequest = undefined;
    }
    return { loaded: false, generation };
  }

  function refresh(): Promise<boolean> {
    signal.throwIfAborted();
    baseline++;
    baselineRequest?.abort();
    queueRequest?.abort();
    queueRequest = undefined;
    following?.abort();
    following = undefined;
    return (loading ??= ctx.fiber.run(load, signal).then(
      ({ loaded, generation }) => {
        loading = undefined;
        // An invalidation may arrive after load returns but before this promise settles.
        if (!signal.aborted && generation !== baseline) return refresh();
        return loaded;
      },
      (error: unknown) => {
        loading = undefined;
        throw error;
      },
    ));
  }

  async function refreshQueue() {
    queueRequest?.abort();
    const controller = new AbortController();
    queueRequest = controller;
    const request = AbortSignal.any([signal, controller.signal]);
    try {
      const queue = await remoteCall(ctx, execution.queue, { id }, request);
      if (!request.aborted) update({ queue });
    } catch (error) {
      if (!request.aborted) throw error;
    }
  }

  async function mutate<T>(operation: () => Promise<T>) {
    signal.throwIfAborted();
    if (state.mutating) throw new Error('Wait for the current conversation operation to finish.');
    update({ mutating: true });
    try {
      const result = await operation();
      signal.throwIfAborted();
      await refresh();
      signal.throwIfAborted();
      return result;
    } finally {
      update({ mutating: false });
    }
  }

  const session: ClientSession = {
    id,
    signal,
    getSnapshot: () => state,
    subscribe(listener) {
      signal.throwIfAborted();
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh,
    async submit(input) {
      await mutate(() => remoteCall(ctx, execution.submit, { id, ...input }, signal));
    },
    revise: (input) => mutate(() => remoteCall(ctx, execution.revise, { id, ...input }, signal)),
    async retry(runId, expectedLeafId) {
      await mutate(() => remoteCall(ctx, execution.retry, { id, run: runId, expectedLeafId }, signal));
    },
    async selectBranch(input) {
      await mutate(() => remoteCall(ctx, execution.selectBranch, { id, ...input }, signal));
    },
    async cancel() {
      signal.throwIfAborted();
      const run = state.run;
      if (!run || !isRunning(run) || state.status === 'cancelling') return;
      update({ status: 'cancelling' });
      try {
        const { cancelled } = await remoteCall(ctx, execution.cancel, { id, run: run.id }, signal);
        if (state.run?.id === run.id && !cancelled) update({ status: 'idle' });
        if (!following && !signal.aborted) await refresh();
      } catch (error) {
        if (state.run?.id === run.id) update({ status: 'idle' });
        throw error;
      }
    },
    async cancelQueue(item) {
      if (item === undefined) await remoteCall(ctx, execution.discardQueue, { id }, signal);
      else await remoteCall(ctx, execution.discardInput, { id, item }, signal);
      await refreshQueue();
    },
    history: (leafId, caller) =>
      remoteCall(ctx, conversation.history, { id, leafId: leafId ?? '' }, AbortSignal.any([signal, caller])),
    branches: (caller) => remoteCall(ctx, execution.branches, { id }, AbortSignal.any([signal, caller])),
    fork: (sourceEntryId) => remoteCall(ctx, execution.fork, { id, sourceEntryId }, signal),
    retryInput: (run, caller) =>
      remoteCall(ctx, execution.retryInput, { id, run }, AbortSignal.any([signal, caller])),
  };

  return {
    session,
    refreshQueue,
    async syncRecords() {
      if (!following) await refresh();
    },
  };
}
