import { useMemo, useSyncExternalStore } from 'react';
import type { Injection, SnapshotSelector } from '../index.ts';
import type { Observable } from '@mini-harness/ui-runtime';

const selectors = new WeakMap<Observable<unknown>, SnapshotSelector<unknown>>();

export function injectProps({ hooks = {}, keyedHooks = {}, ...values }: Injection): Record<string, unknown> {
  const props: Record<string, unknown> = values;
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
    const subscribe = (notify: () => void) => source.subscribe(notify);
    hook = <S>(select: (snapshot: unknown) => S) => {
      const read = useMemo(() => {
        let cached: { snapshot: unknown; selected: S } | undefined;
        return () => {
          const snapshot = source.getSnapshot();
          if (cached && Object.is(cached.snapshot, snapshot)) return cached.selected;
          const selected = select(snapshot);
          cached = { snapshot, selected };
          return selected;
        };
      }, [select]);
      return useSyncExternalStore(subscribe, read);
    };
    selectors.set(source, hook);
  }
  return hook as SnapshotSelector<T>;
}
