import type { Fiber } from '@catyugu/mini-harness/cordis';
import { createNotifier, type Observable } from './observable.ts';

export interface ResourceSnapshot<T> {
  data?: T;
  error?: unknown;
  pending: boolean;
}
export interface Resource<T> extends Observable<ResourceSnapshot<T>> {
  read(): Promise<T>;
  refresh(): Promise<void>;
}
export interface ResourceProvider<D, T> {
  source(descriptor: D | undefined): Observable<ResourceSnapshot<T>>;
  refresh(descriptor: D): Promise<void>;
  acquire(descriptor: D, signal: AbortSignal): Resource<T>;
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
  const pending: ResourceSnapshot<T> = { pending: true };
  function resource(descriptor: D, key: string, source: Observable<ResourceSnapshot<T>>) {
    const signal = activation;
    const consumers = new Map<AbortSignal, Resource<T>>();
    const notifications = createNotifier(signal, report);
    let snapshot = pending;
    let request: AbortController | undefined;
    let current = Promise.resolve();
    const publish = (next: ResourceSnapshot<T>) => {
      snapshot = next;
      notifications.notify();
    };
    const refresh = () => {
      if (!consumers.size || signal.aborted) return current;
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
    const entry = {
      descriptor,
      refresh,
      source,
      getSnapshot: () => snapshot,
      acquire(consumer: AbortSignal) {
        signal.throwIfAborted();
        consumer.throwIfAborted();
        const previous = consumers.get(consumer);
        if (previous) return previous;
        const scope = AbortSignal.any([signal, consumer]);
        const lease: Resource<T> = {
          getSnapshot: () => snapshot,
          subscribe: (listener: () => void) => notifications.subscribe(listener, scope),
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
        };
        consumers.set(consumer, lease);
        scope.addEventListener(
          'abort',
          () => {
            consumers.delete(consumer);
            if (!consumers.size) {
              entries.delete(key);
              request?.abort();
              current = Promise.resolve();
              snapshot = pending;
            }
          },
          { once: true },
        );
        if (consumers.size === 1) void refresh();
        return lease;
      },
    };
    return entry;
  }
  const entries = new Map<string, ReturnType<typeof resource>>();
  function source(descriptor: D, key: string): Observable<ResourceSnapshot<T>> {
    const view: Observable<ResourceSnapshot<T>> = {
      getSnapshot: () => entries.get(key)?.getSnapshot() ?? pending,
      subscribe(listener) {
        activation.throwIfAborted();
        const lifetime = new AbortController();
        const lease = record(descriptor, key, view).acquire(lifetime.signal);
        const unsubscribe = lease.subscribe(listener);
        return () => {
          unsubscribe();
          lifetime.abort();
        };
      },
    };
    return view;
  }
  function record(descriptor: D, key: string, view?: Observable<ResourceSnapshot<T>>) {
    let entry = entries.get(key);
    if (!entry) {
      entry = resource(descriptor, key, view ?? source(descriptor, key));
      entries.set(key, entry);
    }
    return entry;
  }
  const idle: Observable<ResourceSnapshot<T>> = { getSnapshot: () => empty, subscribe: () => () => {} };
  const empty: ResourceSnapshot<T> = { pending: false };
  const provider: ResourceProvider<D, T> = {
    source(descriptor) {
      if (descriptor === undefined) return idle;
      const key = definition.key(descriptor);
      return entries.get(key)?.source ?? source(descriptor, key);
    },
    async refresh(descriptor) {
      await entries.get(definition.key(descriptor))?.refresh();
    },
    acquire(descriptor, consumer) {
      activation.throwIfAborted();
      consumer.throwIfAborted();
      return record(descriptor, definition.key(descriptor)).acquire(consumer);
    },
    async invalidate(matches = () => true) {
      await Promise.all(
        [...entries.values()].filter((entry) => matches(entry.descriptor)).map((entry) => entry.refresh()),
      );
    },
  };
  return provider;
}
