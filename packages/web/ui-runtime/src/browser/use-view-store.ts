import { useCallback, useSyncExternalStore } from 'react';

/** Adapt a view subscription to React without copying its owner's snapshot. */
export function useViewStore<T>(
  subscribe: (listener: () => void, signal: AbortSignal) => void,
  getSnapshot: () => T,
): T {
  const listen = useCallback(
    (listener: () => void) => {
      const lifetime = new AbortController();
      subscribe(listener, lifetime.signal);
      return () => lifetime.abort();
    },
    [subscribe],
  );
  return useSyncExternalStore(listen, getSnapshot);
}
