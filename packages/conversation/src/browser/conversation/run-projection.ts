import type { Context } from 'mini-harness/cordis';
import { discardQueuedInput, readQueue, stopRun } from '@mini-harness/runs/browser/client';
import { isRunning, type RunHistoryEntry, type RunInfo } from '@mini-harness/runs/run-state';
import { updateRecords, updateTools, type RunEvent } from '@mini-harness/runs/stream';
import type { RunSnapshot } from '../../shared/api.ts';
import type { RunProjectionState } from '../run-projection-api.ts';
import { observeRun, readProjection } from '../run-client.ts';

const empty: RunProjectionState = {
  partial: '',
  tools: [],
  records: [],
  queue: [],
  status: 'idle',
};

export function createRunProjection(ctx: Context) {
  const { miniSelection: selection, harnessBrowser: browser } = ctx;
  const subscriptions = new Set<{
    parts: readonly (keyof RunProjectionState)[];
    listener: () => void;
  }>();
  let state = empty;
  let pending: Promise<boolean> | undefined;
  let observation: Promise<void> | undefined;
  let branchRevision = 0;
  let queueRevision = 0;

  function replace(next: RunProjectionState) {
    const previous = state;
    state = next;
    for (const { parts, listener } of subscriptions) {
      if (!parts.some((part) => next[part] !== previous[part])) continue;
      try {
        listener();
      } catch (error) {
        console.error('Run projection subscriber failed', error);
      }
    }
  }

  const update = (patch: Partial<RunProjectionState>) => replace({ ...state, ...patch });

  function reset(status: 'idle' | 'loading') {
    pending = undefined;
    observation = undefined;
    replace({ ...empty, status });
  }

  function display(
    { run, timeline, leafId, model, thinkingLevel, partial, tools, records }: RunSnapshot,
    queue: RunProjectionState['queue'],
  ) {
    update({
      run,
      history: { timeline, leafId, model, thinkingLevel },
      partial,
      tools,
      records,
      queue,
      status: 'idle',
      loadError: undefined,
      connectionError: isRunning(run) && run?.id === state.run?.id ? state.connectionError : undefined,
    });
  }

  function append(entry: RunHistoryEntry) {
    const history = state.history!;
    return history.timeline.some(({ id }) => id === entry.id)
      ? history
      : { ...history, leafId: entry.id, timeline: [...history.timeline, entry] };
  }

  function accept(event: RunEvent) {
    switch (event.type) {
      case 'user':
        update({
          history: { ...append(event.message), model: event.model, thinkingLevel: event.thinkingLevel },
        });
        break;
      case 'assistant-start':
        update({ partial: '' });
        break;
      case 'delta':
        update({ partial: state.partial + event.text });
        break;
      case 'assistant-end':
        update({ history: append(event.message), partial: '' });
        break;
      case 'tool-end':
        update({ history: append(event.message), tools: updateTools(state.tools, event) });
        break;
      case 'tool': {
        const { runId: _runId, runSessionId: _sessionId, sequence: _sequence, ...tool } = event;
        update({ tools: updateTools(state.tools, tool) });
        break;
      }
      case 'tool-output':
        update({ tools: updateTools(state.tools, event) });
        break;
      case 'record-update':
        update({ records: updateRecords(state.records, event) });
        break;
      case 'branch': {
        const history = state.history!;
        const timeline = [...history.timeline];
        for (const record of event.records) {
          const index = timeline.findIndex(({ id }) => id === record.id);
          timeline.splice(index < 0 ? timeline.length : index, index < 0 ? 0 : 1, record);
        }
        const ids = new Set(event.records.map(({ id }) => id));
        update({
          history: { ...history, timeline, leafId: event.leafId },
          records: state.records.filter(({ id }) => !ids.has(id)),
        });
        break;
      }
      case 'snapshot': {
        const { timeline, leafId, model, thinkingLevel, partial, tools, records, run } = event;
        update({
          history: { timeline, leafId, model, thinkingLevel },
          partial,
          tools,
          records,
          run: isRunning(run) ? run : state.run,
        });
        break;
      }
      case 'run':
        if (isRunning(event.run)) update({ run: event.run });
        break;
    }
  }

  async function follow(id: string, run: RunInfo, signal: AbortSignal) {
    let terminal: RunInfo | undefined;
    const task = observeRun(
      id,
      run,
      signal,
      (event) => {
        if ((event.type === 'run' || event.type === 'snapshot') && !isRunning(event.run))
          terminal = event.run;
        accept(event);
      },
      (connectionError) =>
        update({
          connectionError,
          status: state.status === 'cancelling' ? state.status : connectionError ? 'reconnecting' : 'idle',
        }),
    );
    observation = task;
    try {
      await task.finally(() => {
        if (observation === task) observation = undefined;
      });
    } catch (error) {
      if (!signal.aborted)
        update({ status: 'idle', connectionError: error instanceof Error ? error.message : String(error) });
      return;
    }
    if (signal.aborted || (await load())) return;
    if (!signal.aborted && terminal) update({ run: terminal, partial: '', tools: [], records: [] });
  }

  function load() {
    const id = selection.activeConversation;
    if (!id) return Promise.resolve(false);
    if (pending) return pending;
    const signal = AbortSignal.any([selection.signal, ctx.fiber.signal]);
    pending = (async () => {
      try {
        for (;;) {
          const branch = branchRevision;
          const queue = queueRevision;
          const item = await readProjection(id, signal);
          if (signal.aborted) return false;
          if (!isRunning(item.run) && branch !== branchRevision) continue;
          display(item, queue === queueRevision ? item.queue : state.queue);
          if (item.run && isRunning(item.run)) void follow(id, item.run, signal);
          return true;
        }
      } catch (error) {
        if (!signal.aborted)
          update({ status: 'idle', loadError: error instanceof Error ? error.message : String(error) });
        return false;
      }
    })().finally(() => {
      if (!signal.aborted) pending = undefined;
    });
    return pending;
  }

  async function syncQueue(id: string, item?: { remove?: string }) {
    const signal = AbortSignal.any([selection.signal, ctx.fiber.signal]);
    const revision = ++queueRevision;
    try {
      const queue = item ? await discardQueuedInput(ctx, id, item.remove) : await readQueue(ctx, id, signal);
      if (!signal.aborted && revision === queueRevision) update({ queue });
    } catch (error) {
      if (!signal.aborted && revision === queueRevision) throw error;
    }
  }

  const refresh = () => {
    branchRevision++;
    return observation ? Promise.resolve(true) : load();
  };
  ctx.miniSessions.subscribe(() => {
    const latest = browser.session()?.run;
    if (latest && latest.id !== state.run?.id) void refresh();
  }, ctx.fiber.signal);
  ctx.effect(() =>
    ctx.miniProjections.register('conversation-records', {
      async sync(_revision, reconnect, changedId) {
        const id = selection.activeConversation;
        if (!id || (!reconnect && changedId && id !== changedId)) return;
        await refresh();
      },
    }),
  );
  ctx.effect(() =>
    ctx.miniProjections.register('queue', {
      async sync(_revision, reconnect, changedId) {
        const id = selection.activeConversation;
        if (id && (reconnect || !changedId || id === changedId)) await syncQueue(id);
      },
    }),
  );

  return {
    get: () => state,
    running: () => isRunning(state.run),
    subscribe(parts: readonly (keyof RunProjectionState)[], listener: () => void, signal: AbortSignal) {
      if (signal.aborted) return;
      const entry = { parts, listener };
      subscriptions.add(entry);
      signal.addEventListener('abort', () => subscriptions.delete(entry), { once: true });
    },
    reset,
    refresh,
    async cancel() {
      const id = selection.activeConversation;
      if (!id || !isRunning(state.run)) return;
      const signal = AbortSignal.any([selection.signal, ctx.fiber.signal]);
      update({ status: 'cancelling' });
      try {
        await stopRun(ctx, id);
      } catch (error) {
        if (!signal.aborted) {
          if (state.status === 'cancelling')
            update({ status: state.connectionError ? 'reconnecting' : 'idle' });
          throw error;
        }
      }
    },
    cancelQueue(item?: string) {
      const id = selection.activeConversation;
      if (id) return syncQueue(id, { remove: item });
    },
  };
}
