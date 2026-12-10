import type { Fiber } from 'mini-harness/cordis';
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
export interface ResourceProvider<D, T> {
  acquire(descriptor: D, signal: AbortSignal): Resource<T>;
  follow(descriptors: Observable<D | undefined>, signal: AbortSignal): Resource<T | undefined>;
  invalidate(matches?: (descriptor: D) => boolean): Promise<void>;
}

function reading<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
    void task.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

function subscribe(listeners: Set<() => void>, listener: () => void, signal: AbortSignal) {
  if (signal.aborted) return () => {};
  const release = () => {
    listeners.delete(callback);
    signal.removeEventListener('abort', release);
  };
  const callback = () => listener();
  listeners.add(callback);
  signal.addEventListener('abort', release, { once: true });
  return release;
}

/** Provider instances belong to one plugin activation and its authorization context. */
export function createResourceProvider<D, T>(
  definition: {
    key(descriptor: D): string;
    load(descriptor: D, signal: AbortSignal): Promise<T>;
  },
  owner: Pick<Fiber, 'run' | 'signal'>,
  report: (error: unknown) => void = console.error,
): ResourceProvider<D, T> {
  const activation = owner.signal;
  const notify = (listeners: Set<() => void>) => {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        report(error);
      }
    }
  };
  function resource(descriptor: D) {
    const lifetime = new AbortController();
    const signal = AbortSignal.any([activation, lifetime.signal]);
    const consumers = new Map<AbortSignal, { active: boolean; lease: Resource<T> }>();
    const listeners = new Set<() => void>();
    let snapshot: ResourceSnapshot<T> = { pending: true };
    let active = false;
    let request: AbortController | undefined;
    let current = Promise.resolve();
    const publish = (next: ResourceSnapshot<T>) => {
      snapshot = next;
      notify(listeners);
    };
    const refresh = () => {
      if (!active || signal.aborted) return current;
      request?.abort();
      request = new AbortController();
      const own = AbortSignal.any([signal, request.signal]);
      publish({
        ...('data' in snapshot ? { data: snapshot.data } : {}),
        pending: true,
      });
      current = owner
        .run((scope) => definition.load(descriptor, scope), own)
        .then(
          (data) => {
            if (!own.aborted) publish({ data, pending: false });
          },
          (error) => {
            if (!own.aborted) publish({ error, pending: false });
          },
        );
      return current;
    };
    const update = () => {
      const next = [...consumers.values()].some((consumer) => consumer.active);
      if (active === next) return;
      active = next;
      if (active) void refresh();
      else request?.abort();
    };
    return {
      descriptor,
      refresh,
      acquire(consumer: AbortSignal) {
        const previous = consumers.get(consumer);
        if (previous) return previous.lease;
        const scope = AbortSignal.any([signal, consumer]);
        const retained = {
          active: true,
          lease: {
            getSnapshot: () => snapshot,
            subscribe: (listener: () => void) => subscribe(listeners, listener, scope),
            async read() {
              scope.throwIfAborted();
              let task;
              do {
                task = current;
                await reading(task, scope);
              } while (task !== current);
              scope.throwIfAborted();
              if ('error' in snapshot) throw snapshot.error;
              if (!('data' in snapshot)) throw new Error('Resource has not been activated');
              return snapshot.data;
            },
            refresh() {
              scope.throwIfAborted();
              return reading(refresh(), scope);
            },
            setActive(next: boolean) {
              if (scope.aborted) return;
              retained.active = next;
              update();
            },
          },
        };
        consumers.set(consumer, retained);
        scope.addEventListener(
          'abort',
          () => {
            consumers.delete(consumer);
            if (consumers.size) update();
            else {
              entries.delete(definition.key(descriptor));
              lifetime.abort();
            }
          },
          { once: true },
        );
        update();
        return retained.lease;
      },
    };
  }
  const entries = new Map<string, ReturnType<typeof resource>>();
  const provider: ResourceProvider<D, T> = {
    acquire(descriptor, consumer) {
      activation.throwIfAborted();
      consumer.throwIfAborted();
      const key = definition.key(descriptor);
      let entry = entries.get(key);
      if (!entry) {
        entry = resource(descriptor);
        entries.set(key, entry);
      }
      return entry.acquire(consumer);
    },
    follow(descriptors, signal) {
      const consumer = AbortSignal.any([activation, signal]);
      consumer.throwIfAborted();
      const listeners = new Set<() => void>();
      let selection: AbortController | undefined;
      let current: Resource<T> | undefined;
      let key: string | undefined;
      let active = true;
      const empty: ResourceSnapshot<T | undefined> = {
        data: undefined,
        pending: false,
      };
      const sync = () => {
        const descriptor = descriptors.getSnapshot();
        const next = descriptor === undefined ? undefined : definition.key(descriptor);
        if (next === key) return;
        selection?.abort();
        key = next;
        current = undefined;
        if (descriptor !== undefined) {
          selection = new AbortController();
          current = provider.acquire(descriptor, AbortSignal.any([consumer, selection.signal]));
          current.setActive(active);
          current.subscribe(() => notify(listeners));
        }
        notify(listeners);
      };
      sync();
      const unfollow = descriptors.subscribe(sync);
      consumer.addEventListener(
        'abort',
        () => {
          unfollow();
          selection?.abort();
        },
        { once: true },
      );
      return {
        getSnapshot: () => current?.getSnapshot() ?? empty,
        subscribe: (listener) => subscribe(listeners, listener, consumer),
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
        [...entries.values()].filter((entry) => matches(entry.descriptor)).map((entry) => entry.refresh()),
      );
    },
  };
  return provider;
}
