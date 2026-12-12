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
  PropsRenderSlots,
  PropsRenderFactorySlots,
  SnapshotSelector,
  ObservableSource,
} from '@mini-harness/ui-slots/browser/api';
import { ViewScope, useViewSignal } from './composition.ts';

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
  inject: (props: P, viewSignal: AbortSignal) => I,
  View: ComponentType<P & BoundProps<I> & PropsLocale<N> & PropsRenderSlots & PropsRenderFactorySlots>,
  locale: { face: LocaleFace; namespace: N },
): FunctionComponent<P> {
  const translate = locale.face.bind(locale.namespace);
  const text = (value: Parameters<LocaleFace['resolveText']>[0]) => locale.face.resolveText(value);
  const formatError = (error: unknown) => locale.face.formatError(error);
  const subscribe = (notify: () => void) => locale.face.subscribe(notify);
  const read = () => locale.face.getSnapshot();
  return memo(function BoundView(owner: P) {
    const parent = 'signal' in owner && owner.signal instanceof AbortSignal ? owner.signal : undefined;
    const scope = useContext(ViewScope);
    if (!scope) throw new Error('Bound view is outside a Slot or Factory');
    const signal = useViewSignal(parent, scope.signal);
    type Binding = { owner: P; injection: I; signal: AbortSignal; lifetime: AbortController };
    const [bound, setBound] = useState<Binding>();
    const committed = useRef<Binding>(undefined);
    useLayoutEffect(() => {
      if (!signal || signal.aborted) return;
      const lifetime = new AbortController();
      const previous = committed.current;
      try {
        const injection = inject({ ...owner, signal: AbortSignal.any([signal, lifetime.signal]) }, signal);
        committed.current = { owner, injection, signal, lifetime };
        setBound(committed.current);
      } catch (error) {
        lifetime.abort();
        throw error;
      } finally {
        previous?.lifetime.abort();
      }
    }, [owner, signal]);
    const snapshot = useSyncExternalStore(subscribe, read);
    if (!bound || bound.signal !== signal) return null;
    const { hooks = {}, ...values } = bound.injection;
    const props: Record<string, unknown> = {
      ...bound.owner,
      signal: bound.signal,
      ...values,
      renderSlot: scope.renderSlot,
      renderSlotChain: scope.renderSlotChain,
      renderFactorySlot: scope.renderFactorySlot,
      t: translate,
      text,
      formatError,
      localeRevision: snapshot.revision,
    };
    for (const [name, source] of Object.entries(hooks))
      props['use' + name[0]!.toUpperCase() + name.slice(1)] = bindSnapshot(source);
    return createElement(
      View,
      props as P & BoundProps<I> & PropsLocale<N> & PropsRenderSlots & PropsRenderFactorySlots,
    );
  });
}
