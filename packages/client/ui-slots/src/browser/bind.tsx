import { createElement, useEffect, useMemo, useSyncExternalStore, type ComponentType } from 'react';
import type {
  BoundProps,
  Injection,
  LocaleFace,
  LocaleNamespace,
  PropsLocale,
  SnapshotSelector,
  ObservableSource,
} from './api.ts';

const selectors = new WeakMap<ObservableSource<unknown>, SnapshotSelector<unknown>>();

/** The renderer alone turns a domain observable into a React selector hook. */
export function bindSnapshot<T>(source: ObservableSource<T>): SnapshotSelector<T> {
  let hook = selectors.get(source);
  if (!hook) {
    hook = (select) => {
      const current = typeof source === 'function' ? source() : source;
      const bound = useMemo(
        () => ({
          subscribe: (notify: () => void) => current.subscribe(notify),
          getSnapshot: () => current.getSnapshot(),
        }),
        [current],
      );
      const value = useSyncExternalStore(bound.subscribe, bound.getSnapshot);
      return select(value);
    };
    selectors.set(source, hook);
  }
  return hook as SnapshotSelector<T>;
}

/** Injection runs in the owning plugin's closure; components only see its face. */
export function bindView<P extends object, I extends Injection, N extends LocaleNamespace>(
  inject: (props: P) => I,
  View: ComponentType<P & BoundProps<I> & PropsLocale<N>>,
  locale: { face: LocaleFace; namespace: N },
): ComponentType<P> {
  const translate = locale.face.bind(locale.namespace);
  const text = (value: Parameters<LocaleFace['resolveText']>[0]) => locale.face.resolveText(value);
  const formatError = (error: unknown) => locale.face.formatError(error);
  const subscribe = (notify: () => void) => locale.face.subscribe(notify);
  const read = () => locale.face.getSnapshot();
  return function BoundView(owner: P) {
    const parent = 'signal' in owner && owner.signal instanceof AbortSignal ? owner.signal : undefined;
    const lifetime = useMemo(() => new AbortController(), [parent]);
    const signal = useMemo(
      () => (parent ? AbortSignal.any([parent, lifetime.signal]) : undefined),
      [parent, lifetime],
    );
    useEffect(() => () => lifetime.abort(), [lifetime]);
    const scoped = signal ? { ...owner, signal } : owner;
    const { hooks = {}, ...values } = inject(scoped);
    const snapshot = useSyncExternalStore(subscribe, read);
    const props: Record<string, unknown> = {
      ...scoped,
      ...values,
      t: translate,
      text,
      formatError,
      localeRevision: snapshot.revision,
    };
    for (const [name, source] of Object.entries(hooks))
      props['use' + name[0]!.toUpperCase() + name.slice(1)] = bindSnapshot(source);
    return createElement(View, props as P & BoundProps<I> & PropsLocale<N>);
  };
}
