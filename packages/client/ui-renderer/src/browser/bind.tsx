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
  RenderFactorySlot,
  RenderSlot,
  SnapshotSelector,
  ObservableSource,
  SlotChildren,
} from '@mini-harness/ui-slots/browser/api';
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
  inject: (props: P, viewSignal: AbortSignal) => I,
  View: ComponentType<P & BoundProps<I> & PropsLocale<N> & PropsRenderSlots & PropsRenderFactorySlots>,
  locale: { face: LocaleFace; namespace: N },
  renderSlot: RenderSlot,
  renderFactorySlot: RenderFactorySlot,
  children?: SlotChildren,
): FunctionComponent<P> {
  const translate = locale.face.bind(locale.namespace);
  const text = (value: Parameters<LocaleFace['resolveText']>[0]) => locale.face.resolveText(value);
  const formatError = (error: unknown) => locale.face.formatError(error);
  const subscribe = (notify: () => void) => locale.face.subscribe(notify);
  const read = () => locale.face.getSnapshot();
  return memo(function BoundView(owner: P) {
    const parent = 'signal' in owner && owner.signal instanceof AbortSignal ? owner.signal : undefined;
    const inherited = useContext(ChildSlots)?.signal;
    const signal = useViewSignal(parent, inherited);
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
    const composition = useMemo(
      () => (children && bound ? { children, signal: bound.signal } : undefined),
      [children, bound?.signal],
    );
    if (!bound || bound.signal !== signal) return null;
    const { hooks = {}, ...values } = bound.injection;
    const props: Record<string, unknown> = {
      ...bound.owner,
      signal: bound.signal,
      ...values,
      renderSlot,
      renderFactorySlot,
      t: translate,
      text,
      formatError,
      localeRevision: snapshot.revision,
    };
    for (const [name, source] of Object.entries(hooks))
      props['use' + name[0]!.toUpperCase() + name.slice(1)] = bindSnapshot(source);
    const element = createElement(
      View,
      props as P & BoundProps<I> & PropsLocale<N> & PropsRenderSlots & PropsRenderFactorySlots,
    );
    return composition ? <ChildSlots value={composition}>{element}</ChildSlots> : element;
  });
}
