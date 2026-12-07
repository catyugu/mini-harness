import type { Context } from 'mini-harness/cordis';
import {
  applyActivity,
  isRunning,
  type QueueEntry,
  type RunInfo,
  type RunEvent,
  type RunProjection as ReplaySnapshot,
} from '@mini-harness/conversation-execution/stream';
import {
  discardQueuedInput,
  readProjection,
  readQueue,
  reviseInput,
  retryQueuedInput,
  selectBranch,
  sendInput,
  stopRun,
} from '../execution-client.ts';
import type { RunProjection, RunProjectionState } from '../run-projection-api.ts';
import { observeRun } from '../run-client.ts';

type ProjectionContent = Omit<RunProjectionState, 'status' | 'mutating'>;

const resetPartial = (partial = '') => ({ partial, partialId: Symbol() });
const emptyProjection = (): ProjectionContent => ({ ...resetPartial(), records: [], queue: [] });

interface Visit {
  id: string;
  signal: AbortSignal;
  historyRevision: number;
  queueRevision: number;
  pending?: Promise<boolean>;
  observing: boolean;
  cancelling?: symbol;
}

function status(visit: Visit | undefined, state: ProjectionContent): RunProjectionState['status'] {
  if (visit && !state.history && state.loadError === undefined) return 'loading';
  if (visit?.cancelling) return 'cancelling';
  return visit?.observing && state.connectionError ? 'reconnecting' : 'idle';
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

function snapshotState({ timeline, leafId, model, thinkingLevel, partial, records }: ReplaySnapshot) {
  return { history: { timeline, leafId, model, thinkingLevel }, ...resetPartial(partial), records };
}

export function createRunProjection(ctx: Context): RunProjection {
  const { miniSelection: selection, miniSessions: sessions } = ctx;
  const lifetime = ctx.fiber.signal;
  const subscriptions = new Set<{
    parts: readonly (keyof RunProjectionState)[];
    listener: () => void;
  }>();
  const mutations = new Set<string>();
  let visit = selectedVisit();
  const initial = emptyProjection();
  let state: RunProjectionState = { ...initial, status: status(visit, initial), mutating: false };

  function selectedVisit(): Visit | undefined {
    const id = selection.activeConversation;
    if (!id) return;
    return {
      id,
      signal: AbortSignal.any([selection.signal, lifetime]),
      historyRevision: 0,
      queueRevision: 0,
      observing: false,
    };
  }

  function replace(content: ProjectionContent) {
    const previous = state;
    const next = {
      ...content,
      status: status(visit, content),
      mutating: !!visit && mutations.has(visit.id),
    };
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

  const update = (patch: Partial<ProjectionContent>) => replace({ ...state, ...patch });

  function accept(event: RunEvent) {
    switch (event.type) {
      case 'branch': {
        const history = state.history;
        if (!history) throw new Error('Run replay requires a history snapshot');
        const timeline = [...history.timeline];
        for (const entry of event.entries) {
          const index = timeline.findIndex(({ type, id }) => type === entry.type && id === entry.id);
          timeline.splice(index < 0 ? timeline.length : index, index < 0 ? 0 : 1, entry);
        }
        const activity = applyActivity(state, event);
        update({
          history: { ...(event.selection ?? history), timeline, leafId: event.leafId },
          ...activity,
          ...(state.partial && activity.partial === '' ? resetPartial() : {}),
        });
        break;
      }
      case 'snapshot':
        update({ ...snapshotState(event), run: isRunning(event.run) ? event.run : state.run });
        break;
      case 'run':
        if (isRunning(event.run)) update({ run: event.run });
        else if (state.partial) update(resetPartial());
        break;
      case 'assistant-start':
        update({ ...applyActivity(state, event), partialId: Symbol() });
        break;
      default:
        update(applyActivity(state, event));
    }
  }

  async function follow(current: Visit, run: RunInfo) {
    const { id, signal } = current;
    let terminal: RunInfo | undefined;
    try {
      await observeRun(
        id,
        run,
        signal,
        (event) => {
          if ((event.type === 'run' || event.type === 'snapshot') && !isRunning(event.run))
            terminal = event.run;
          accept(event);
        },
        (connectionError) => update({ connectionError }),
      );
    } catch (error) {
      current.observing = false;
      current.cancelling = undefined;
      if (!signal.aborted) update({ connectionError: errorMessage(error) });
      return;
    }
    current.observing = false;
    if (signal.aborted) return;
    if (!(await refresh()) && !signal.aborted) {
      current.cancelling = undefined;
      update({ ...resetPartial(), records: [], run: terminal, connectionError: undefined });
    }
  }

  async function load(current: Visit) {
    const { id, signal } = current;
    try {
      for (;;) {
        const { historyRevision, queueRevision } = current;
        const item = await readProjection(id, signal);
        if (signal.aborted) return false;
        const active = item.run && isRunning(item.run) ? item.run : undefined;
        // Active replay covers changes after the snapshot's cursor. Settled history cannot catch up that way.
        if (!active && historyRevision !== current.historyRevision) continue;
        const sameRun = active && active.id === state.run?.id;
        if (!sameRun) current.cancelling = undefined;
        current.observing = !!active;
        update({
          ...snapshotState(item),
          run: item.run,
          queue: queueRevision === current.queueRevision ? item.queue : state.queue,
          loadError: undefined,
          connectionError: sameRun ? state.connectionError : undefined,
        });
        if (active && !signal.aborted) void follow(current, active);
        return true;
      }
    } catch (error) {
      if (!signal.aborted) update({ loadError: errorMessage(error) });
      return false;
    }
  }

  function refresh() {
    const current = visit;
    if (!current || current.signal.aborted) return Promise.resolve(false);
    if (current.observing) return Promise.resolve(true);
    current.historyRevision++;
    return (current.pending ??= load(current).finally(() => {
      current.pending = undefined;
    }));
  }

  async function mutate<T>(id: string, operation: () => Promise<T>): Promise<T> {
    if (mutations.has(id)) throw new Error('Wait for the current conversation operation to finish.');
    mutations.add(id);
    replace(state);
    try {
      const result = await operation();
      if (visit?.id === id) await refresh();
      return result;
    } finally {
      mutations.delete(id);
      replace(state);
    }
  }

  async function syncQueue(current: Visit, request: () => Promise<QueueEntry[]>) {
    const revision = ++current.queueRevision;
    try {
      const queue = await request();
      if (!current.signal.aborted && revision === current.queueRevision) update({ queue });
    } catch (error) {
      if (!current.signal.aborted && revision === current.queueRevision) throw error;
    }
  }

  selection.subscribe(() => {
    if (visit ? !visit.signal.aborted : !selection.activeConversation) return;
    visit = selectedVisit();
    replace(emptyProjection());
    void refresh();
  }, lifetime);
  sessions.subscribe(() => {
    const latest = sessions.find(selection.activeConversation)?.run;
    if (latest && latest.id !== state.run?.id) void refresh();
  }, lifetime);
  ctx.effect(() =>
    ctx.miniProjections.register('conversation-records', {
      async sync(_revision, reconnect, changedId) {
        if (visit && (reconnect || !changedId || visit.id === changedId)) await refresh();
      },
    }),
  );
  ctx.effect(() =>
    ctx.miniProjections.register('queue', {
      async sync(_revision, reconnect, changedId) {
        const current = visit;
        if (current && !current.signal.aborted && (reconnect || !changedId || current.id === changedId))
          await syncQueue(current, () => readQueue(ctx, current.id, current.signal));
      },
    }),
  );

  void refresh();
  return {
    get: () => state,
    running: () => isRunning(state.run),
    subscribe(parts, listener, signal) {
      if (signal.aborted) return;
      const entry = { parts, listener };
      subscriptions.add(entry);
      signal.addEventListener('abort', () => subscriptions.delete(entry), { once: true });
    },
    refresh,
    async submit(id, input) {
      await mutate(id, () => sendInput(id, input));
    },
    revise: (id, input) => mutate(id, () => reviseInput(id, input)),
    async selectBranch(id, input) {
      await mutate(id, () => selectBranch(id, input));
    },
    async cancel() {
      const current = visit;
      const run = state.run;
      if (!current || current.signal.aborted || !run || !isRunning(run) || current.cancelling) return;
      const request = Symbol();
      const currentRequest = () => !current.signal.aborted && current.cancelling === request;
      const clear = () => {
        current.cancelling = undefined;
        replace(state);
      };
      current.cancelling = request;
      replace(state);
      try {
        const { cancelled } = await stopRun(current.id, run.id);
        if (!currentRequest()) return;
        if (!cancelled) clear();
        if (!current.observing) await refresh();
      } catch (error) {
        if (currentRequest()) {
          clear();
          throw error;
        }
      }
    },
    retryQueue(item, options) {
      const current = visit;
      if (current && !current.signal.aborted)
        return syncQueue(current, () => retryQueuedInput(current.id, item, options));
    },
    cancelQueue(item) {
      const current = visit;
      if (current && !current.signal.aborted)
        return syncQueue(current, () => discardQueuedInput(current.id, item));
    },
  };
}

export default {
  inject: ['miniSelection', 'miniSessions', 'miniProjections'],
  provide: ['miniRunProjection'],
  apply(ctx: Context) {
    ctx.provide('miniRunProjection', createRunProjection(ctx));
  },
};
