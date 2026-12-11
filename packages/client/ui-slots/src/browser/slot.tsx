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
import type { Observable } from '@mini-harness/ui-runtime/observable';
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

function MountedView<P extends object>({
  view,
  owner,
  scope,
  parent,
  ancestor,
  matched,
  children,
}: {
  view: SlotView<P, unknown>;
  owner?: object;
  scope: ViewScope;
  parent?: AbortSignal;
  ancestor?: AbortSignal;
  matched?: unknown;
  children?: ReactNode;
}) {
  const signal = useViewSignal(view.signal, parent, ancestor);
  const composition = useMemo(() => {
    if (!signal) return;
    return { children: view.children, signal, scope };
  }, [view.children, signal, scope]);
  if (!composition || composition.signal.aborted) return null;
  return (
    <ChildSlots value={composition}>
      {createElement(
        view.View as ComponentType<P>,
        { ...owner, signal: composition.signal, scope, matched, children } as P,
      )}
    </ChildSlots>
  );
}

const empty: readonly unknown[] = [];
const noSource: Observable<readonly unknown[]> = { getSnapshot: () => empty, subscribe: () => () => {} };

function chainSources<P extends object>(
  views: readonly SlotView<P, unknown>[],
  scope: ViewScope,
  signal: AbortSignal,
) {
  const sources = views.map((view) => {
    if (typeof view.source === 'function') return view.source(scope, AbortSignal.any([signal, view.signal]));
    return view.source;
  });
  let snapshot: readonly unknown[] = sources.map((source) => source?.getSnapshot());
  return {
    getSnapshot() {
      const next = sources.map((source) => source?.getSnapshot());
      if (next.some((value, index) => !Object.is(value, snapshot[index]))) snapshot = next;
      return snapshot;
    },
    subscribe(listener: () => void) {
      const dispose = sources.map((source) => source?.subscribe(listener));
      return () => {
        for (const remove of dispose) remove?.();
      };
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
  const [binding, setBinding] = useState<{ views: typeof views; source: Observable<readonly unknown[]> }>();
  useLayoutEffect(() => {
    if (!signal || signal.aborted) return;
    const lifetime = new AbortController();
    const source = chainSources(views, scope, AbortSignal.any([signal, lifetime.signal]));
    setBinding({ views, source });
    return () => lifetime.abort();
  }, [views, signal]);
  const source = binding?.source ?? noSource;
  const snapshots = useSyncExternalStore(source.subscribe, source.getSnapshot);
  if (!signal || signal.aborted || binding?.views !== views) return props.fallback;
  for (const [index, view] of views.entries()) {
    const matched = view.select!({ ...props.owner, scope, signal } as P, snapshots[index]);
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
        <ViewBoundary key={view.id + ':' + scopeKey(scope)} fallback={inner}>
          <MountedView
            view={view}
            {...(owner ? { owner } : {})}
            scope={scope}
            {...(signal ? { parent: signal } : {})}
            {...(permitted ? { ancestor: permitted.signal } : {})}
          >
            {inner}
          </MountedView>
        </ViewBoundary>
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
