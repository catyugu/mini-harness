import {
  Component,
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
  const children = typeof permitted?.children === 'function' ? permitted.children() : permitted?.children;
  if (children && !children.some((name) => name === props.outlet.name))
    throw new Error('Undeclared child slot: ' + props.outlet.name);
  return <Outlet {...props} />;
}

// Cache component identities, not mounted instances or their error state.
const supervised = new WeakMap<object, WeakMap<object, object>>();

function supervise<P extends object>(View: ComponentType<P>, Fallback: ComponentType<P>): ComponentType<P> {
  if (View === Fallback) return Fallback;
  let choices = supervised.get(View);
  if (!choices) {
    choices = new WeakMap();
    supervised.set(View, choices);
  }
  const previous = choices.get(Fallback);
  if (previous) return previous as ComponentType<P>;
  function LocalView(props: P) {
    return (
      <ViewBoundary fallback={<Fallback {...props} />}>
        <View {...props} />
      </ViewBoundary>
    );
  }
  choices.set(Fallback, LocalView);
  // A recursive factory may pass the selected component to another occurrence.
  supervised.set(LocalView, new WeakMap([[Fallback, LocalView]]));
  return LocalView;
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
  const useFactorySlot = useMemo<UseFactorySlot<N>>(
    () => (name, fallback) => supervise(slots?.[name] ?? fallback, fallback),
    [slots],
  );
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
  signal,
  fallback,
  place,
}: OutletProps<P>) {
  const permitted = useContext(ChildSlots);
  const views = useSyncExternalStore(outlet.subscribe, outlet.getSnapshot);
  let selected = views;
  if (outlet.kind === 'keyed') {
    const keys = typeof entryKey === 'string' ? [entryKey] : entryKey;
    selected = [];
    for (const key of keys) {
      const view = views.find((entry) => entry.key === key);
      if (!view) continue;
      selected = [view];
      break;
    }
  }
  const items = selected.map((view) => (
    <ViewBoundary key={view.id} fallback={fallback}>
      <MountedView
        view={view}
        composition={composition}
        {...(owner ? { owner } : {})}
        {...(signal ? { parent: signal } : {})}
        {...(permitted ? { ancestor: permitted.signal } : {})}
      />
    </ViewBoundary>
  ));
  if (place) return place(items);
  return items.length ? items : fallback;
}
