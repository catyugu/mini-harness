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
  selectBranch,
  sendInput,
  stopRun,
} from '../execution-client.ts';
import type {
  HistorySnapshot,
  PartialReply,
  RunProjection,
  RunProjectionState,
} from '../run-projection-api.ts';
import { observeRun } from '../run-client.ts';

type ProjectionContent = Omit<RunProjectionState, 'activity' | 'mutating'>;

const resetPartial = (partial = '') => ({ partial, partialId: Symbol() });
const emptyProjection = (visit: Visit | undefined): ProjectionContent => ({
  history: { state: visit ? 'loading' : 'unselected' },
  run: undefined,
  connectionError: undefined,
  records: [],
  queue: [],
});

interface Loading {
  kind: 'loading';
  again: boolean;
  done: Promise<void>;
}

interface Visit {
  id: string;
  signal: AbortSignal;
  phase: 'idle' | 'observing' | Loading;
  queueRequest: AbortController | undefined;
  cancelling: symbol | undefined;
}

function activity(visit: Visit | undefined, state: ProjectionContent): RunProjectionState['activity'] {
  if (visit?.cancelling) return 'cancelling';
  return visit?.phase === 'observing' && state.connectionError ? 'reconnecting' : 'idle';
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

function snapshotState({ timeline, leafId, model, thinkingLevel, records }: ReplaySnapshot) {
  return {
    history: {
      state: 'ready',
      data: {
        timeline,
        leafId,
        ...(model ? { model } : {}),
        ...(thinkingLevel === undefined ? {} : { thinkingLevel }),
      },
    } satisfies HistorySnapshot,
    records,
  };
}

export function createRunProjection(ctx: Context): RunProjection {
  const { miniSelection: selection, miniSessions: sessions } = ctx;
  const lifetime = ctx.fiber.signal;
  const events = new EventTarget();
  const subscribe = (event: string, listener: () => void, signal: AbortSignal = lifetime) => {
    events.addEventListener(event, listener, { signal: AbortSignal.any([lifetime, signal]) });
    return () => events.removeEventListener(event, listener);
  };
  const mutations = new Set<string>();
  let visit = selectedVisit();
  const initial = emptyProjection(visit);
  let state: RunProjectionState = { ...initial, activity: activity(visit, initial), mutating: false };
  let partial = resetPartial();

  function selectedVisit(): Visit | undefined {
    const id = selection.activeConversation;
    if (!id) return;
    return {
      id,
      signal: AbortSignal.any([selection.signal, lifetime]),
      phase: 'idle',
      queueRequest: undefined,
      cancelling: undefined,
    };
  }

  function publish(patch?: Partial<ProjectionContent>, reply = partial) {
    const streamed = reply.partial !== partial.partial || reply.partialId !== partial.partialId;
    if (streamed) partial = reply;
    if (patch) {
      state = {
        ...state,
        ...patch,
        activity: activity(visit, { ...state, ...patch }),
        mutating: !!visit && mutations.has(visit.id),
      };
      events.dispatchEvent(new Event('change'));
    }
    if (streamed) events.dispatchEvent(new Event('partial'));
  }

  function accept(event: RunEvent) {
    switch (event.type) {
      case 'branch': {
        const history = state.history;
        if (history.state !== 'ready') throw new Error('Run replay requires a history snapshot');
        const timeline = [...history.data.timeline];
        for (const entry of event.entries) {
          const index = timeline.findIndex(({ type, id }) => type === entry.type && id === entry.id);
          timeline.splice(index < 0 ? timeline.length : index, index < 0 ? 0 : 1, entry);
        }
        const next = applyActivity({ records: state.records, partial: partial.partial }, event);
        publish(
          {
            history: {
              ...history,
              data: { ...(event.selection ?? history.data), timeline, leafId: event.leafId },
            },
            records: next.records ?? state.records,
          },
          partial.partial && next.partial === '' ? resetPartial() : partial,
        );
        break;
      }
      case 'snapshot':
        publish(
          { ...snapshotState(event), run: isRunning(event.run) ? event.run : state.run },
          resetPartial(event.partial),
        );
        break;
      case 'run':
        if (isRunning(event.run)) publish({ run: event.run });
        else if (partial.partial) publish(undefined, resetPartial());
        break;
      case 'assistant-start':
        publish(undefined, resetPartial());
        break;
      case 'delta':
        publish(undefined, { ...partial, partial: partial.partial + event.text });
        break;
      case 'record-update': {
        const { records } = applyActivity({ records: state.records, partial: partial.partial }, event);
        if (records) publish({ records });
        break;
      }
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
        (connectionError) => publish({ connectionError }),
      );
    } catch (error) {
      current.phase = 'idle';
      current.cancelling = undefined;
      if (!signal.aborted) publish({ connectionError: errorMessage(error) });
      return;
    }
    current.phase = 'idle';
    if (signal.aborted) return;
    await refresh();
    if (!signal.aborted && state.history.error !== undefined) {
      current.cancelling = undefined;
      publish({ records: [], run: terminal, connectionError: undefined }, resetPartial());
    }
  }

  async function load(current: Visit, loading: Loading) {
    const { id, signal } = current;
    try {
      for (;;) {
        loading.again = false;
        const queueRequest = current.queueRequest;
        const item = await readProjection(id, signal);
        if (signal.aborted) return;
        const active = item.run && isRunning(item.run) ? item.run : undefined;
        // Active replay covers changes after the snapshot's cursor. Settled history cannot catch up that way.
        if (!active && loading.again) continue;
        const sameRun = active && active.id === state.run?.id;
        if (!sameRun) current.cancelling = undefined;
        current.phase = active ? 'observing' : 'idle';
        publish(
          {
            ...snapshotState(item),
            run: item.run,
            queue: queueRequest === current.queueRequest ? item.queue : state.queue,
            connectionError: sameRun ? state.connectionError : undefined,
          },
          resetPartial(item.partial),
        );
        if (active && !signal.aborted) void follow(current, active);
        return;
      }
    } catch (error) {
      current.phase = 'idle';
      if (!signal.aborted) {
        const history = state.history;
        publish({
          history:
            history.state === 'ready'
              ? { ...history, error: errorMessage(error) }
              : { state: 'failed', error: errorMessage(error) },
        });
      }
    }
  }

  async function refresh() {
    const current = visit;
    if (!current || current.signal.aborted || current.phase === 'observing') return;
    if (current.phase !== 'idle') {
      current.phase.again = true;
      return current.phase.done;
    }
    const loading: Loading = {
      kind: 'loading',
      again: false,
      done: Promise.resolve().then(() => load(current, loading)),
    };
    current.phase = loading;
    return loading.done;
  }

  async function mutate<T>(id: string, operation: () => Promise<T>): Promise<T> {
    if (mutations.has(id)) throw new Error('Wait for the current conversation operation to finish.');
    mutations.add(id);
    publish({});
    try {
      const result = await operation();
      if (visit?.id === id) await refresh();
      return result;
    } finally {
      mutations.delete(id);
      publish({});
    }
  }

  async function syncQueue(current: Visit, request: (signal: AbortSignal) => Promise<QueueEntry[]>) {
    current.queueRequest?.abort();
    const controller = new AbortController();
    current.queueRequest = controller;
    const signal = AbortSignal.any([current.signal, controller.signal]);
    try {
      const queue = await request(signal);
      if (!signal.aborted) publish({ queue });
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }

  ctx.on('selection/changed', () => {
    if (visit ? !visit.signal.aborted : !selection.activeConversation) return;
    visit = selectedVisit();
    publish(emptyProjection(visit), resetPartial());
    void refresh();
  });
  sessions.subscribe(() => {
    const latest = sessions.find(selection.activeConversation)?.run;
    if (latest && latest.id !== state.run?.id) void refresh();
  }, lifetime);
  ctx.miniProjections.register('conversation-records', {
    async sync(_revision, reconnect, changedId) {
      if (visit && (reconnect || !changedId || visit.id === changedId)) await refresh();
    },
  });
  ctx.miniProjections.register('queue', {
    async sync(_revision, reconnect, changedId) {
      const current = visit;
      if (current && !current.signal.aborted && (reconnect || !changedId || current.id === changedId))
        await syncQueue(current, (signal) => readQueue(ctx, current.id, signal));
    },
  });

  void refresh();
  return {
    get: () => state,
    running: () => isRunning(state.run),
    subscribe: (listener, signal) => subscribe('change', listener, signal),
    getPartial: () => partial,
    subscribePartial: (listener) => subscribe('partial', listener),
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
        publish({});
      };
      current.cancelling = request;
      publish({});
      try {
        const { cancelled } = await stopRun(current.id, run.id);
        if (!currentRequest()) return;
        if (!cancelled) clear();
        if (current.phase !== 'observing') await refresh();
      } catch (error) {
        if (currentRequest()) {
          clear();
          throw error;
        }
      }
    },
    async cancelQueue(item) {
      const current = visit;
      if (current && !current.signal.aborted)
        await syncQueue(current, () => discardQueuedInput(current.id, item));
    },
  };
}
