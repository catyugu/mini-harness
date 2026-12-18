/** A readonly source keeps its snapshot identity until its state changes. */
export interface Observable<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}

/** Notification only: the feature keeps its state, while each subscription owns its lifetime. */
export function createNotifier(owner: AbortSignal, report: (error: unknown) => void = console.error) {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void, consumer: AbortSignal = owner) {
      const signal = consumer === owner ? owner : AbortSignal.any([owner, consumer]);
      if (signal.aborted) return () => {};
      const callback = () => listener();
      const dispose = () => {
        listeners.delete(callback);
        signal.removeEventListener('abort', dispose);
      };
      listeners.add(callback);
      signal.addEventListener('abort', dispose, { once: true });
      return dispose;
    },
    notify() {
      for (const listener of listeners) {
        try {
          listener();
        } catch (error) {
          report(error);
        }
      }
    },
  };
}

/** A single optional value is visible only during the supplying activation. */
export function createBinding<T>(owner: AbortSignal) {
  const { notify, subscribe } = createNotifier(owner);
  let current: { value: T } | undefined;
  return {
    subscribe,
    getSnapshot: () => current?.value,
    bind(value: T) {
      const binding = (current = { value });
      notify();
      return () => {
        if (current !== binding) return;
        current = undefined;
        notify();
      };
    },
  };
}
