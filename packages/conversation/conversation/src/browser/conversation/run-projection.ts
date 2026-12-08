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

interface Visit {
  id: string;
  signal: AbortSignal;
  reloadRequested: boolean;
  queueRequest?: AbortController;
  pending?: Promise<boolean>;
  observing: boolean;
  cancelling?: symbol;
}

function activity(visit: Visit | undefined, state: ProjectionContent): RunProjectionState['activity'] {
  if (visit?.cancelling) return 'cancelling';
  return visit?.observing && state.connectionError ? 'reconnecting' : 'idle';
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

function snapshotState({ timeline, leafId, model, thinkingLevel, partial, records }: ReplaySnapshot) {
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
    ...resetPartial(partial),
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
      reloadRequested: false,
      observing: false,
    };
  }

  function replace(content: ProjectionContent, reply = partial) {
    const next = {
      ...content,
      activity: activity(visit, content),
      mutating: !!visit && mutations.has(visit.id),
    };
    const changed =
      next.history !== state.history ||
      next.run !== state.run ||
      next.records !== state.records ||
      next.queue !== state.queue ||
      next.activity !== state.activity ||
      next.mutating !== state.mutating ||
      next.connectionError !== state.connectionError;
    const streamed = reply.partial !== partial.partial || reply.partialId !== partial.partialId;
    if (changed) state = next;
    if (streamed) partial = reply;
    if (changed) events.dispatchEvent(new Event('change'));
    if (streamed) events.dispatchEvent(new Event('partial'));
  }

  function update({
    partial: text = partial.partial,
    partialId = partial.partialId,
    ...patch
  }: Partial<ProjectionContent & PartialReply>) {
    replace({ ...state, ...patch }, { partial: text, partialId });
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
        const activity = applyActivity({ ...state, ...partial }, event);
        update({
          history: {
            ...history,
            data: { ...(event.selection ?? history.data), timeline, leafId: event.leafId },
          },
          ...activity,
          ...(partial.partial && activity.partial === '' ? resetPartial() : {}),
        });
        break;
      }
      case 'snapshot':
        update({ ...snapshotState(event), run: isRunning(event.run) ? event.run : state.run });
        break;
      case 'run':
        if (isRunning(event.run)) update({ run: event.run });
        else if (partial.partial) update(resetPartial());
        break;
      case 'assistant-start':
        update({ ...applyActivity({ ...state, ...partial }, event), partialId: Symbol() });
        break;
      default:
        update(applyActivity({ ...state, ...partial }, event));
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
      delete current.cancelling;
      if (!signal.aborted) update({ connectionError: errorMessage(error) });
      return;
    }
    current.observing = false;
    if (signal.aborted) return;
    if (!(await refresh()) && !signal.aborted) {
      delete current.cancelling;
      update({ ...resetPartial(), records: [], run: terminal, connectionError: undefined });
    }
  }

  async function load(current: Visit) {
    const { id, signal } = current;
    try {
      for (;;) {
        current.reloadRequested = false;
        const queueRequest = current.queueRequest;
        const item = await readProjection(id, signal);
        if (signal.aborted) return false;
        const active = item.run && isRunning(item.run) ? item.run : undefined;
        // Active replay covers changes after the snapshot's cursor. Settled history cannot catch up that way.
        if (!active && current.reloadRequested) continue;
        const sameRun = active && active.id === state.run?.id;
        if (!sameRun) delete current.cancelling;
        current.observing = !!active;
        update({
          ...snapshotState(item),
          run: item.run,
          queue: queueRequest === current.queueRequest ? item.queue : state.queue,
          connectionError: sameRun ? state.connectionError : undefined,
        });
        if (active && !signal.aborted) void follow(current, active);
        return true;
      }
    } catch (error) {
      if (!signal.aborted) {
        const history = state.history;
        update({
          history:
            history.state === 'ready'
              ? { ...history, error: errorMessage(error) }
              : { state: 'failed', error: errorMessage(error) },
        });
      }
      return false;
    }
  }

  function refresh() {
    const current = visit;
    if (!current || current.signal.aborted) return Promise.resolve(false);
    if (current.observing) return Promise.resolve(true);
    current.reloadRequested = true;
    return (current.pending ??= load(current).finally(() => {
      delete current.pending;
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

  async function syncQueue(current: Visit, request: (signal: AbortSignal) => Promise<QueueEntry[]>) {
    current.queueRequest?.abort();
    const controller = new AbortController();
    current.queueRequest = controller;
    const signal = AbortSignal.any([current.signal, controller.signal]);
    try {
      const queue = await request(signal);
      if (!signal.aborted) update({ queue });
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }

  ctx.on('selection/changed', () => {
    if (visit ? !visit.signal.aborted : !selection.activeConversation) return;
    visit = selectedVisit();
    replace(emptyProjection(visit), resetPartial());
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
        delete current.cancelling;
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
    async cancelQueue(item) {
      const current = visit;
      if (current && !current.signal.aborted)
        await syncQueue(current, () => discardQueuedInput(current.id, item));
    },
  };
}
