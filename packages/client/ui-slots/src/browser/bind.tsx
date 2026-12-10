import {
  createElement,
  memo,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from 'react';
import type {
  BoundProps,
  Injection,
  LocaleFace,
  LocaleNamespace,
  PropsLocale,
  SnapshotSelector,
  ObservableSource,
  SlotChildren,
} from './api.ts';
import { ChildSlots, useViewSignal } from './composition.ts';

const selectors = new WeakMap<ObservableSource<unknown>, SnapshotSelector<unknown>>();

/** The renderer alone turns a domain observable into a React selector hook. */
export function bindSnapshot<T>(source: ObservableSource<T>): SnapshotSelector<T> {
  let hook = selectors.get(source);
  if (!hook) {
    hook = <S,>(select: (snapshot: unknown) => S) => {
      const current = typeof source === 'function' ? source() : source;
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

/** Acquire injected business resources only after a view commits. */
export function bindView<P extends object, I extends Injection, N extends LocaleNamespace>(
  inject: (props: P) => I,
  View: ComponentType<P & BoundProps<I> & PropsLocale<N>>,
  locale: { face: LocaleFace; namespace: N },
  children?: SlotChildren,
): ComponentType<P> {
  const translate = locale.face.bind(locale.namespace);
  const text = (value: Parameters<LocaleFace['resolveText']>[0]) => locale.face.resolveText(value);
  const formatError = (error: unknown) => locale.face.formatError(error);
  const subscribe = (notify: () => void) => locale.face.subscribe(notify);
  const read = () => locale.face.getSnapshot();
  return memo(function BoundView(owner: P) {
    const parent = 'signal' in owner && owner.signal instanceof AbortSignal ? owner.signal : undefined;
    const inherited = useContext(ChildSlots)?.signal;
    const signal = useViewSignal(parent, inherited);
    const [bound, setBound] = useState<{ injection: I; signal: AbortSignal }>();
    useLayoutEffect(() => {
      if (signal && !signal.aborted) setBound({ injection: inject({ ...owner, signal }), signal });
    }, [owner, signal]);
    const snapshot = useSyncExternalStore(subscribe, read);
    const composition = useMemo(
      () => (children && bound ? { children, signal: bound.signal } : undefined),
      [children, bound?.signal],
    );
    if (!bound || bound.signal !== signal) return null;
    const { hooks = {}, ...values } = bound.injection;
    const props: Record<string, unknown> = {
      ...owner,
      signal: bound.signal,
      ...values,
      t: translate,
      text,
      formatError,
      localeRevision: snapshot.revision,
    };
    for (const [name, source] of Object.entries(hooks))
      props['use' + name[0]!.toUpperCase() + name.slice(1)] = bindSnapshot(source);
    const element = createElement(View, props as P & BoundProps<I> & PropsLocale<N>);
    return composition ? <ChildSlots value={composition}>{element}</ChildSlots> : element;
  });
}
