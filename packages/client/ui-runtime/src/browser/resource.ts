import type { Observable } from './observable.ts';

export interface ResourceSnapshot<T> {
  data?: T;
  error?: unknown;
  pending: boolean;
}
export interface Resource<T> extends Observable<ResourceSnapshot<T>> {
  read(): Promise<T>;
  refresh(): Promise<void>;
  setActive(active: boolean): void;
}

function reading<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
    void task.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

function resource<T>(
  fetch: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
  report: (error: unknown) => void,
) {
  let snapshot: ResourceSnapshot<T> = { pending: true };
  let active = false;
  let request: AbortController | undefined;
  let current = Promise.resolve();
  const pending = new Set<Promise<void>>();
  const listeners = new Set<() => void>();
  const publish = (next: ResourceSnapshot<T>) => {
    snapshot = next;
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        report(error);
      }
    }
  };
  const refresh = () => {
    if (!active || signal.aborted) return current;
    request?.abort();
    request = new AbortController();
    const own = AbortSignal.any([signal, request.signal]);
    publish({ ...('data' in snapshot ? { data: snapshot.data } : {}), pending: true });
    const task = Promise.resolve()
      .then(() => {
        own.throwIfAborted();
        return fetch(own);
      })
      .then(
        (data) => {
          if (!own.aborted) publish({ data, pending: false });
        },
        (error: unknown) => {
          if (!own.aborted) publish({ error, pending: false });
        },
      );
    current = task;
    pending.add(task);
    void task.finally(() => pending.delete(task));
    return task;
  };
  signal.addEventListener(
    'abort',
    () => {
      request?.abort();
      listeners.clear();
    },
    { once: true },
  );
  const value: Resource<T> = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      if (signal.aborted) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async read() {
      signal.throwIfAborted();
      let task;
      do {
        task = current;
        await reading(task, signal);
      } while (task !== current);
      signal.throwIfAborted();
      if ('error' in snapshot) throw snapshot.error;
      if (!('data' in snapshot)) throw new Error('Resource has not been activated');
      return snapshot.data;
    },
    refresh,
    setActive(next) {
      if (active === next) return;
      active = next;
      if (active) void refresh();
      else request?.abort();
    },
  };
  return { value, settled: () => Promise.all(pending) };
}

export interface ResourceProvider<D, T> {
  acquire(descriptor: D, signal: AbortSignal): Resource<T>;
  follow(descriptors: Observable<D | undefined>, signal: AbortSignal): Resource<T | undefined>;
  invalidate(matches?: (descriptor: D) => boolean): Promise<void>;
  dispose(): Promise<void>;
}

/** Provider instances are scoped to the owning plugin and its authorization context. */
export function createResourceProvider<D, T>(
  definition: { key(descriptor: D): string; load(descriptor: D, signal: AbortSignal): Promise<T> },
  lifetime: AbortSignal,
  report: (error: unknown) => void = console.error,
): ResourceProvider<D, T> {
  type Entry = {
    descriptor: D;
    controller: AbortController;
    state: ReturnType<typeof resource<T>>;
    consumers: Map<AbortSignal, { active: boolean; lease: Resource<T>; release(): void }>;
  };
  const entries = new Map<string, Entry>();
  const draining = new Set<Promise<unknown>>();
  const controller = new AbortController();
  const signal = AbortSignal.any([lifetime, controller.signal]);
  function retire(key: string, entry: Entry) {
    entries.delete(key);
    entry.controller.abort();
    for (const consumer of entry.consumers.values()) consumer.release();
    const done = entry.state.settled();
    draining.add(done);
    void done.finally(() => draining.delete(done));
  }
  signal.addEventListener(
    'abort',
    () => {
      for (const [key, entry] of entries) retire(key, entry);
    },
    { once: true },
  );

  const provider: ResourceProvider<D, T> = {
    acquire(descriptor, consumer) {
      signal.throwIfAborted();
      consumer.throwIfAborted();
      const key = definition.key(descriptor);
      let entry = entries.get(key);
      if (!entry) {
        const controller = new AbortController();
        entry = {
          descriptor,
          controller,
          state: resource(
            (signal) => definition.load(descriptor, signal),
            AbortSignal.any([signal, controller.signal]),
            report,
          ),
          consumers: new Map(),
        };
        entries.set(key, entry);
      }
      const previous = entry.consumers.get(consumer);
      if (previous) return previous.lease;
      const own = entry;
      const scope = AbortSignal.any([signal, own.controller.signal, consumer]);
      const subscriptions = new Set<() => void>();
      const update = () => own.state.value.setActive([...own.consumers.values()].some((item) => item.active));
      const release = () => {
        consumer.removeEventListener('abort', release);
        for (const unsubscribe of subscriptions) unsubscribe();
        own.consumers.delete(consumer);
        if (entries.get(key) !== own) return;
        if (own.consumers.size) update();
        else retire(key, own);
      };
      const retained = {
        active: true,
        release,
        lease: {
          ...entry.state.value,
          subscribe(listener: () => void) {
            if (scope.aborted) return () => {};
            const stop = own.state.value.subscribe(listener);
            const unsubscribe = () => {
              stop();
              subscriptions.delete(unsubscribe);
            };
            subscriptions.add(unsubscribe);
            return unsubscribe;
          },
          async read() {
            scope.throwIfAborted();
            return reading(own.state.value.read(), scope);
          },
          refresh() {
            scope.throwIfAborted();
            return reading(own.state.value.refresh(), scope);
          },
          setActive(active: boolean) {
            if (scope.aborted) return;
            retained.active = active;
            update();
          },
        },
      };
      entry.consumers.set(consumer, retained);
      consumer.addEventListener('abort', release, { once: true });
      update();
      return retained.lease;
    },
    follow(descriptors, owner) {
      const consumer = AbortSignal.any([signal, owner]);
      consumer.throwIfAborted();
      const listeners = new Set<() => void>();
      let selection: AbortController | undefined;
      let current: Resource<T> | undefined;
      let key: string | undefined;
      let active = true;
      let release: (() => void) | undefined;
      const empty: ResourceSnapshot<T | undefined> = { data: undefined, pending: false };
      const notify = () => {
        for (const listener of listeners) {
          try {
            listener();
          } catch (error) {
            report(error);
          }
        }
      };
      const sync = () => {
        const descriptor = descriptors.getSnapshot();
        const next = descriptor === undefined ? undefined : definition.key(descriptor);
        if (next === key) return;
        release?.();
        selection?.abort();
        key = next;
        current = undefined;
        if (descriptor !== undefined) {
          selection = new AbortController();
          current = provider.acquire(descriptor, AbortSignal.any([consumer, selection.signal]));
          current.setActive(active);
          release = current.subscribe(notify);
        }
        notify();
      };
      sync();
      const unfollow = descriptors.subscribe(sync);
      consumer.addEventListener(
        'abort',
        () => {
          unfollow();
          release?.();
          selection?.abort();
          listeners.clear();
        },
        { once: true },
      );
      return {
        getSnapshot: () => current?.getSnapshot() ?? empty,
        subscribe(listener) {
          if (consumer.aborted) return () => {};
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        async read() {
          consumer.throwIfAborted();
          return current?.read();
        },
        async refresh() {
          consumer.throwIfAborted();
          await current?.refresh();
        },
        setActive(next) {
          active = next;
          current?.setActive(next);
        },
      };
    },
    async invalidate(matches = () => true) {
      await Promise.all(
        [...entries.values()]
          .filter((entry) => matches(entry.descriptor))
          .map((entry) => entry.state.value.refresh()),
      );
    },
    async dispose() {
      controller.abort();
      await Promise.all(draining);
    },
  };
  return provider;
}
