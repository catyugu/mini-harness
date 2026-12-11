import {
  Component,
  createElement,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import { ChildSlots, resolveScope, scopeKey, useViewSignal } from './composition.ts';
import type {
  SlotEntryKey,
  SlotKeyProps,
  SlotMap,
  SlotName,
  SlotOutlet,
  SlotOwnerProps,
  SlotProps,
  SlotView,
  ViewScope,
} from './api.ts';

export class ViewBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (this.state.failed) return this.props.fallback ?? null;
    return this.props.children;
  }
}

/** Copies compete only after commit, so abandoned renders never consume the owner's content. */
function childGate(signal: AbortSignal) {
  const claims = new Set<object>();
  const notifier = createNotifier(signal);
  return {
    getSnapshot: () => (signal.aborted ? undefined : claims.values().next().value),
    subscribe(notify: () => void) {
      const unsubscribe = notifier.subscribe(notify);
      signal.addEventListener('abort', notify, { once: true });
      return () => {
        unsubscribe();
        signal.removeEventListener('abort', notify);
      };
    },
    claim(identity: object) {
      if (signal.aborted) return;
      claims.add(identity);
      notifier.notify();
      return () => {
        claims.delete(identity);
        notifier.notify();
      };
    },
  };
}

function ChildrenOnce({ children, gate }: { children: ReactNode; gate: ReturnType<typeof childGate> }) {
  const [identity] = useState(() => ({}));
  useLayoutEffect(() => gate.claim(identity), [gate, identity]);
  const selected = useSyncExternalStore(gate.subscribe, gate.getSnapshot);
  return selected === identity ? children : null;
}

function MountedView<P extends object>({
  view,
  owner,
  scope,
  parent,
  ancestor,
  matched,
  children,
  once,
}: {
  view: SlotView<P, unknown>;
  owner?: object;
  scope: ViewScope;
  parent?: AbortSignal;
  ancestor?: AbortSignal;
  matched?: unknown;
  children?: ReactNode;
  once?: boolean;
}) {
  const signal = useViewSignal(view.signal, parent, ancestor);
  const gate = useMemo(() => (once && signal ? childGate(signal) : undefined), [once, signal]);
  const composition = useMemo(() => {
    if (!signal) return;
    return { children: view.children, signal, scope };
  }, [view.children, signal, scope]);
  if (!composition || composition.signal.aborted) return null;
  const content = gate ? <ChildrenOnce gate={gate}>{children}</ChildrenOnce> : children;
  const element = createElement(
    view.View as ComponentType<P>,
    {
      ...owner,
      signal: composition.signal,
      scope,
      matched,
      children: content,
    } as P,
  );
  return (
    <ChildSlots value={composition}>
      {gate ? <ViewBoundary fallback={content}>{element}</ViewBoundary> : element}
    </ChildSlots>
  );
}

const empty: ReadonlyMap<object, unknown> = new Map();
const noSource: Observable<ReadonlyMap<object, unknown>> = {
  getSnapshot: () => empty,
  subscribe: () => () => {},
};

function chainSources<P extends object>(scope: ViewScope, signal: AbortSignal) {
  const sources = new Map<
    SlotView<P, unknown>,
    { source: Observable<unknown> | undefined; lifetime: AbortController }
  >();
  const notifier = createNotifier(signal);
  let snapshot: ReadonlyMap<object, unknown> = empty;
  function publish() {
    const next = new Map([...sources].map(([view, { source }]) => [view, source?.getSnapshot()]));
    if (
      next.size === snapshot.size &&
      [...next].every(([view, value]) => snapshot.has(view) && Object.is(value, snapshot.get(view)))
    )
      return;
    snapshot = next;
    notifier.notify();
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: notifier.subscribe,
    reconcile(views: readonly SlotView<P, unknown>[]) {
      if (signal.aborted) return;
      const selected = new Set(views);
      for (const [view, entry] of sources) if (!selected.has(view)) entry.lifetime.abort();
      for (const view of views) {
        if (sources.has(view) || view.signal.aborted) continue;
        const lifetime = new AbortController();
        const acquired = AbortSignal.any([signal, view.signal, lifetime.signal]);
        try {
          const source = typeof view.source === 'function' ? view.source(scope, acquired) : view.source;
          const unsubscribe = source?.subscribe(publish);
          const release = () => {
            unsubscribe?.();
            sources.delete(view);
            publish();
          };
          sources.set(view, { source, lifetime });
          acquired.addEventListener('abort', release, { once: true });
          if (acquired.aborted) release();
        } catch (error) {
          lifetime.abort();
          throw error;
        }
      }
      publish();
    },
    dispose() {
      for (const entry of sources.values()) entry.lifetime.abort();
    },
  };
}

interface RenderProps<P extends object> {
  outlet: SlotOutlet<P, unknown>;
  owner?: object;
  entryKey?: string;
  only?: string | readonly string[];
  signal?: AbortSignal;
  fallback?: ReactNode;
  children?: ReactNode;
  scope?: ViewScope;
  place?(items: readonly ReactElement[]): ReactNode;
}

function Chain<P extends object>({
  views,
  props,
  scope,
  ancestor,
}: {
  views: readonly SlotView<P, unknown>[];
  props: RenderProps<P>;
  scope: ViewScope;
  ancestor?: AbortSignal;
}) {
  const signal = useViewSignal(props.outlet.signal, props.signal, ancestor);
  // Scope identity is the Chain key; ordinary render objects preserve the committed sources.
  const sources = useMemo(() => (signal ? chainSources<P>(scope, signal) : undefined), [signal]);
  useLayoutEffect(() => () => sources?.dispose(), [sources]);
  useLayoutEffect(() => sources?.reconcile(views), [sources, views]);
  const source = sources ?? noSource;
  const snapshots = useSyncExternalStore(source.subscribe, source.getSnapshot);
  if (!signal || signal.aborted) return props.fallback;
  for (const view of views) {
    if (!snapshots.has(view)) continue;
    const matched = view.select!({ ...props.owner, scope, signal } as P, snapshots.get(view));
    if (matched === undefined) continue;
    return (
      <ViewBoundary key={view.id} fallback={props.fallback}>
        <MountedView
          view={view}
          {...(props.owner ? { owner: props.owner } : {})}
          scope={scope}
          parent={signal}
          matched={matched}
        />
      </ViewBoundary>
    );
  }
  return props.fallback;
}

type Owner<N extends SlotName, K extends SlotEntryKey<N>> = SlotOwnerProps<N> & SlotKeyProps<N, K>;
type OwnerOption<N extends SlotName, K extends SlotEntryKey<N>> = keyof Owner<N, K> extends never
  ? { owner?: Owner<N, K> }
  : { owner: Owner<N, K> };
export type SlotRenderProps<N extends SlotName, K extends SlotEntryKey<N>> = Omit<
  RenderProps<SlotProps<N>>,
  'outlet' | 'owner' | 'entryKey' | 'only'
> & {
  outlet: SlotOutlet<SlotProps<N>, unknown, N>;
} & OwnerOption<N, NoInfer<K>> &
  (SlotMap[N]['kind'] extends 'keyed' ? { entryKey: K } : { entryKey?: string }) &
  (SlotMap[N]['kind'] extends 'list' ? { only?: string | readonly string[] } : { only?: never });

/** Wrapper-free rendering also permits inline slots inside paragraphs and other phrasing content. */
export function Slot<N extends SlotName, K extends SlotEntryKey<N> = SlotEntryKey<N>>(
  props: SlotRenderProps<N, K>,
) {
  const { outlet, owner, entryKey, signal, fallback, children, place } = props;
  const permitted = useContext(ChildSlots);
  if (permitted) {
    if (!permitted.children.some((child) => child.name === outlet.name && child.signal === outlet.signal))
      throw new Error('Undeclared child slot: ' + outlet.name);
  } else if (outlet.name !== 'root')
    throw new Error('A child slot requires its declaring host: ' + outlet.name);
  const views = useSyncExternalStore(outlet.subscribe, outlet.getSnapshot);
  const scope = resolveScope(outlet.scope, props.scope ?? permitted?.scope);
  if (outlet.signal.aborted || permitted?.signal.aborted) return null;
  if (outlet.kind === 'chain')
    return (
      <Chain
        key={scopeKey(scope)}
        views={views}
        props={props}
        scope={scope}
        {...(permitted ? { ancestor: permitted.signal } : {})}
      />
    );
  let selected = views;
  if (outlet.kind === 'keyed') {
    if (entryKey === undefined) throw new Error('A keyed slot requires an entry key: ' + outlet.name);
    selected = views.filter((view) => view.key === entryKey);
  }
  if (outlet.kind === 'list' && props.only !== undefined) {
    const ids = typeof props.only === 'string' ? [props.only] : props.only;
    selected = views.filter((view) => ids.includes(view.identity));
  }
  if (outlet.kind === 'hoc') {
    const exact = new Set(
      views.filter((view) => view.key === entryKey && view.key !== undefined).map((view) => view.identity),
    );
    selected = views.filter((view) => {
      if (view.key === undefined) return !exact.has(view.identity);
      return view.key === entryKey;
    });
    const content = <ChildSlots value={permitted}>{children}</ChildSlots>;
    return selected.reduceRight<ReactNode>(
      (inner, view) => (
        <MountedView
          key={view.id + ':' + scopeKey(scope)}
          view={view}
          once
          {...(owner ? { owner } : {})}
          scope={scope}
          {...(signal ? { parent: signal } : {})}
          {...(permitted ? { ancestor: permitted.signal } : {})}
        >
          {inner}
        </MountedView>
      ),
      content,
    );
  }
  if (!selected.length) return fallback ?? null;
  const items = selected.map((view) => (
    <ViewBoundary key={view.id + ':' + scopeKey(scope)} fallback={fallback}>
      <MountedView
        view={view}
        {...(owner ? { owner } : {})}
        scope={scope}
        {...(signal ? { parent: signal } : {})}
        {...(permitted ? { ancestor: permitted.signal } : {})}
      />
    </ViewBoundary>
  ));
  return place ? place(items) : items;
}
