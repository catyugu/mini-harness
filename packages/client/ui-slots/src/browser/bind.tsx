import {
  createElement,
  memo,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type FunctionComponent,
} from 'react';
import type {
  BoundProps,
  Injection,
  LocaleFace,
  LocaleNamespace,
  PropsLocale,
  SnapshotSelector,
  ObservableSource,
} from './api.ts';
import type { Observable } from '@mini-harness/ui-runtime/observable';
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

function ownerSource<P extends object>(initial: P) {
  let snapshot = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    publish(next: P) {
      snapshot = next;
      for (const notify of listeners) notify();
    },
  };
}
const noSubscription = () => () => {};

/** One committed occurrence acquires one binding; its readonly owner source publishes prop updates. */
export function bindView<P extends object, I extends Injection, N extends LocaleNamespace>(
  inject: (owner: Observable<P>, viewSignal: AbortSignal) => I,
  View: ComponentType<P & BoundProps<I> & PropsLocale<N>>,
  locale: { face: LocaleFace; namespace: N },
): FunctionComponent<P> {
  const translate = locale.face.bind(locale.namespace);
  const text = (value: Parameters<LocaleFace['resolveText']>[0]) => locale.face.resolveText(value);
  const formatError = (error: unknown) => locale.face.formatError(error);
  const subscribe = (notify: () => void) => locale.face.subscribe(notify);
  const read = () => locale.face.getSnapshot();
  return memo(function BoundView(owner: P) {
    const parent = 'signal' in owner && owner.signal instanceof AbortSignal ? owner.signal : undefined;
    const inherited = useContext(ChildSlots);
    const signal = useViewSignal(parent, inherited?.signal);
    type Binding = {
      source: ReturnType<typeof ownerSource<P>>;
      injection: I;
      signal: AbortSignal;
      parent: AbortSignal;
    };
    const [bound, setBound] = useState<Binding>();
    const committed = useRef<Binding>(undefined);
    useLayoutEffect(() => {
      if (!signal || signal.aborted) return;
      const lifetime = new AbortController();
      const bindingSignal = AbortSignal.any([signal, lifetime.signal]);
      const source = ownerSource({ ...owner, signal: bindingSignal });
      try {
        const injection = inject(source, bindingSignal);
        committed.current = { source, injection, signal: bindingSignal, parent: signal };
        setBound(committed.current);
      } catch (error) {
        lifetime.abort();
        throw error;
      }
      return () => {
        lifetime.abort();
        committed.current = undefined;
      };
    }, [signal]);
    useLayoutEffect(() => {
      const current = committed.current;
      if (current && current.parent === signal) current.source.publish({ ...owner, signal: current.signal });
    }, [owner, signal]);
    const props = useSyncExternalStore(
      bound?.source.subscribe ?? noSubscription,
      bound?.source.getSnapshot ?? (() => owner),
    );
    const snapshot = useSyncExternalStore(subscribe, read);
    const composition = useMemo(() => {
      if (!inherited || !bound) return;
      return { ...inherited, signal: bound.signal };
    }, [inherited, bound]);
    if (!bound || bound.parent !== signal || bound.signal.aborted) return null;
    const { hooks = {}, ...values } = bound.injection;
    const rendered: Record<string, unknown> = {
      ...props,
      signal: bound.signal,
      ...values,
      t: translate,
      text,
      formatError,
      localeRevision: snapshot.revision,
    };
    for (const [name, source] of Object.entries(hooks))
      rendered['use' + name[0]!.toUpperCase() + name.slice(1)] = bindSnapshot(source);
    const element = createElement(View, rendered as P & BoundProps<I> & PropsLocale<N>);
    if (composition) return <ChildSlots value={composition}>{element}</ChildSlots>;
    return element;
  });
}
