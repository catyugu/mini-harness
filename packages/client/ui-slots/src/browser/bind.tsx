import {
  createElement,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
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
import { ChildSlots } from './composition.ts';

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
  return function BoundView(owner: P) {
    const parent = 'signal' in owner && owner.signal instanceof AbortSignal ? owner.signal : undefined;
    const inherited = useContext(ChildSlots)?.signal;
    const mounted = useRef<{
      controller: AbortController;
      owner: P;
      signal: AbortSignal;
      parent: AbortSignal | undefined;
      inherited: AbortSignal | undefined;
    }>(undefined);
    const [bound, setBound] = useState<{ injection: I; signal: AbortSignal }>();
    useLayoutEffect(() => {
      const previous = mounted.current;
      if (
        previous &&
        previous.inherited === inherited &&
        Object.keys(owner).length === Object.keys(previous.owner).length &&
        Object.entries(owner).every(([key, value]) => Object.is(value, Reflect.get(previous.owner, key)))
      )
        return;
      const reusable = previous && previous.parent === parent && previous.inherited === inherited;
      if (previous && !reusable) previous.controller.abort();
      const controller = reusable ? previous.controller : new AbortController();
      const parents = [controller.signal];
      if (parent) parents.push(parent);
      if (inherited) parents.push(inherited);
      const signal = reusable ? previous.signal : AbortSignal.any(parents);
      const scoped = { ...owner, signal };
      try {
        const value = inject(scoped);
        mounted.current = { controller, owner, signal, parent, inherited };
        setBound({ injection: value, signal });
      } catch (error) {
        controller.abort();
        mounted.current = undefined;
        throw error;
      }
    });
    useLayoutEffect(
      () => () => {
        mounted.current?.controller.abort();
        mounted.current = undefined;
      },
      [],
    );
    const snapshot = useSyncExternalStore(subscribe, read);
    const composition = useMemo(
      () => (children && bound ? { children, signal: bound.signal } : undefined),
      [children, bound?.signal],
    );
    if (!bound) return null;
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
  };
}
