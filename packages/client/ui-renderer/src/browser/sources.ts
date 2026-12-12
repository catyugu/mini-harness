import { useMemo, useSyncExternalStore } from 'react';
import type { Injection, SnapshotSelector } from '@mini-harness/ui-slots/browser/api';
import type { Observable } from '@mini-harness/ui-slots/browser/api';

const selectors = new WeakMap<Observable<unknown>, SnapshotSelector<unknown>>();

export function injectProps(injection: Injection): Record<string, unknown> {
  const { hooks = {}, keyedHooks = {}, ...values } = injection;
  const props: Record<string, unknown> = { ...values };
  for (const [name, source] of Object.entries(hooks))
    props['use' + name[0]!.toUpperCase() + name.slice(1)] = observableHook(source);
  for (const [name, source] of Object.entries(keyedHooks))
    props['use' + name[0]!.toUpperCase() + name.slice(1)] = (
      key: never,
      select: (value: unknown) => unknown,
    ) => observableHook(source(key))(select);
  return props;
}

/** The renderer alone turns a domain observable into a React selector hook. */
export function observableHook<T>(source: Observable<T>): SnapshotSelector<T> {
  let hook = selectors.get(source);
  if (!hook) {
    hook = <S>(select: (snapshot: unknown) => S) => {
      const current = source;
      const subscribe = useMemo(() => (notify: () => void) => current.subscribe(notify), [current]);
      const read = useMemo(() => {
        let cached: { snapshot: unknown; selected: S } | undefined;
        return () => {
          const snapshot = current.getSnapshot();
          if (cached && Object.is(cached.snapshot, snapshot)) return cached.selected;
          const selected = select(snapshot);
          cached = { snapshot, selected };
          return selected;
        };
      }, [current, select]);
      return useSyncExternalStore(subscribe, read);
    };
    selectors.set(source, hook);
  }
  return hook as SnapshotSelector<T>;
}
