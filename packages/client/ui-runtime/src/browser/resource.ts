import type { Observable } from './observable.ts';

export interface ResourceSnapshot<T> {
  data?: T;
  error?: unknown;
  pending: boolean;
}
export interface Resource<T> extends Observable<ResourceSnapshot<T>> {
  refresh(): void;
  setActive(active: boolean): void;
}

/** A caller-owned read; activation and invalidation remain with the feature. */
export function createResource<T>(
  fetch: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
  report: (error: unknown) => void = console.error,
): Resource<T> {
  let snapshot: ResourceSnapshot<T> = { pending: true };
  let active = false;
  let request: AbortController | undefined;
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
    if (!active || signal.aborted) return;
    request?.abort();
    request = new AbortController();
    const own = AbortSignal.any([signal, request.signal]);
    publish({ ...(snapshot.data === undefined ? {} : { data: snapshot.data }), pending: true });
    void fetch(own)
      .then((data) => {
        if (!own.aborted) publish({ data, pending: false });
      })
      .catch((error: unknown) => {
        if (!own.aborted) publish({ error, pending: false });
      });
  };
  signal.addEventListener(
    'abort',
    () => {
      request?.abort();
      listeners.clear();
    },
    { once: true },
  );
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,
    setActive(next) {
      if (active === next) return;
      active = next;
      if (active) refresh();
      else request?.abort();
    },
  };
}
