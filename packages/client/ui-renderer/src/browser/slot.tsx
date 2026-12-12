import {
  Component,
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from 'react';
import { ChildSlots, useViewSignal } from './composition.ts';
import type {
  FactoryComponentPropsOf,
  FactoryInput,
  FactoryName,
  FactoryRenderOptions,
  RenderSlotOptions,
  PropsRenderSlots,
  PropsRenderFactorySlots,
  UseFactorySlot,
  SlotOutlet,
  SlotView,
  SlotViewProps,
} from '@mini-harness/ui-slots/browser/api';

const FactoryAncestry = createContext<ReadonlySet<string>>(new Set());

class ViewBoundary extends Component<{ children: ReactNode; fallback?: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) return this.props.fallback ?? null;
    return this.props.children;
  }
}

type Composition = PropsRenderSlots & PropsRenderFactorySlots;
type Owner<P> = Omit<P, 'signal' | keyof Composition>;

function MountedView<P extends object>({
  view,
  owner,
  parent,
  ancestor,
  composition,
}: {
  view: SlotView<P, unknown>;
  owner?: Owner<P>;
  composition: Composition;
  parent?: AbortSignal;
  ancestor?: AbortSignal;
}) {
  const signal = useViewSignal(view.signal, parent, ancestor);
  const scope = useMemo(
    () => (signal ? { children: view.children, signal } : undefined),
    [view.children, signal],
  );
  if (!scope) return null;
  const View = view.View;
  return (
    <ChildSlots value={scope}>
      <View {...({ ...owner, ...composition, signal: scope.signal } as P)} />
    </ChildSlots>
  );
}

type OutletProps<P extends object> = {
  outlet: SlotOutlet<P, unknown>;
  owner?: Owner<P>;
  composition: Composition;
} & RenderSlotOptions;

export function Slot<P extends object = SlotViewProps & Composition>(props: OutletProps<P>) {
  const permitted = useContext(ChildSlots);
  if (permitted && !Object.hasOwn(permitted.children, props.outlet.name))
    throw new Error('Undeclared child slot: ' + props.outlet.name);
  return <Outlet {...props} />;
}

function useLocalComponent<P extends object>(
  View: ComponentType<P>,
  Fallback: ComponentType<P>,
): ComponentType<P> {
  return useMemo(() => {
    if (View === Fallback) return Fallback;
    return function LocalView(props: P) {
      return (
        <ViewBoundary fallback={<Fallback {...props} />}>
          <View {...props} />
        </ViewBoundary>
      );
    };
  }, [View, Fallback]);
}

/** Local components are chosen at this call site, not registered in another ledger. */
export function FactorySlot<N extends FactoryName>({
  outlet,
  owner,
  slots,
  ...options
}: {
  outlet: SlotOutlet<FactoryComponentPropsOf<N>, unknown>;
  owner: FactoryInput<N>;
  composition: Composition;
} & FactoryRenderOptions<N>) {
  const useFactorySlot: UseFactorySlot<N> = (name, fallback) =>
    useLocalComponent(slots?.[name] ?? fallback, fallback);
  return (
    <Outlet
      outlet={outlet}
      owner={{ ...owner, useFactorySlot } as Owner<FactoryComponentPropsOf<N>>}
      {...options}
    />
  );
}

function Outlet<P extends object>({
  outlet,
  owner,
  composition,
  entryKey = '',
  only,
  signal,
  fallback,
  place,
}: OutletProps<P>) {
  const permitted = useContext(ChildSlots);
  const views = useSyncExternalStore(outlet.subscribe, outlet.getSnapshot);
  const ancestors = useContext(FactoryAncestry);
  const factory = outlet.kind === 'factory';
  const nextAncestors = useMemo(
    () => (factory ? new Set(ancestors).add(outlet.name) : ancestors),
    [ancestors, factory, outlet.name],
  );
  if (factory && views.length && ancestors.has(outlet.name))
    throw new Error('Recursive render of factory: ' + outlet.name);
  let selected = views;
  if (outlet.kind === 'list' && only !== undefined) {
    selected = views.filter((entry) => entry.key === only);
  } else if (outlet.kind === 'keyed') {
    const keys = typeof entryKey === 'string' ? [entryKey] : entryKey;
    selected = [];
    for (const key of keys) {
      const view = views.find((entry) => entry.key === key);
      if (!view) continue;
      selected = [view];
      break;
    }
  }
  const items = selected.map((view) => {
    const mounted = (
      <MountedView
        view={view}
        composition={composition}
        {...(owner ? { owner } : {})}
        {...(signal ? { parent: signal } : {})}
        {...(permitted ? { ancestor: permitted.signal } : {})}
      />
    );
    return (
      <ViewBoundary key={view.id} fallback={fallback}>
        {factory ? <FactoryAncestry value={nextAncestors}>{mounted}</FactoryAncestry> : mounted}
      </ViewBoundary>
    );
  });
  if (place) return place(items);
  return items.length ? items : fallback;
}
