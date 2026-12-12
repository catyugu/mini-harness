import {
  Component,
  createElement,
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from 'react';
import { ViewScope, useViewSignal } from './composition.ts';
import type { SlotCore } from '@mini-harness/ui-slots/browser/core';
import type {
  FactoryComponentPropsOf,
  FactoryInput,
  FactoryName,
  FactoryRenderOptions,
  RenderSlotOptions,
  RenderSlot,
  RenderFactorySlot,
  SlotComponentPropsOf,
  SlotName,
  SlotRenderOwner,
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
type Registration = Pick<SlotView, 'children' | 'signal'>;

// The render shares belong to the selected registration, not the React position.
const renderShares = new WeakMap<Registration, Composition>();

function boundComposition(core: SlotCore, entry: Registration): Composition {
  let composition = renderShares.get(entry);
  if (!composition) {
    const renderSlot: RenderSlot = <N extends SlotName>(
      name: N,
      owner: SlotRenderOwner<N>,
      options?: RenderSlotOptions,
    ) => {
      if (entry.signal.aborted) throw new Error('Render from a disposed Slot registration: ' + name);
      if (!Object.hasOwn(entry.children, name)) throw new Error('Undeclared child slot: ' + name);
      return createElement(Slot<SlotComponentPropsOf<N>>, {
        core,
        outlet: core.outlet<SlotComponentPropsOf<N>, unknown>(name),
        owner,
        ...options,
      });
    };
    const renderFactorySlot: RenderFactorySlot = <N extends FactoryName>(
      name: N,
      owner: FactoryInput<N>,
      options?: FactoryRenderOptions<N>,
    ) => {
      if (entry.signal.aborted) throw new Error('Render from a disposed Factory caller: ' + name);
      return createElement(FactorySlot<N>, {
        core,
        outlet: core.outlet<FactoryComponentPropsOf<N>, unknown>(name),
        owner,
        ...options,
      });
    };
    composition = { renderSlot, renderFactorySlot };
    renderShares.set(entry, composition);
  }
  return composition;
}

function MountedView<P extends object>({
  view,
  owner,
  parent,
  ancestor,
  core,
}: {
  view: SlotView<P, unknown>;
  owner?: Owner<P>;
  core: SlotCore;
  parent?: AbortSignal;
  ancestor?: AbortSignal;
}) {
  const signal = useViewSignal(view.signal, parent, ancestor);
  const composition = boundComposition(core, view);
  const scope = useMemo(() => (signal ? { ...composition, signal } : undefined), [composition, signal]);
  if (!scope) return null;
  const View = view.View;
  return (
    <ViewScope value={scope}>
      <View {...({ ...owner, ...scope } as P)} />
    </ViewScope>
  );
}

type OutletProps<P extends object> = {
  outlet: SlotOutlet<P, unknown>;
  owner?: Owner<P>;
  core: SlotCore;
} & RenderSlotOptions;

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
  core: SlotCore;
} & FactoryRenderOptions<N>) {
  const useFactorySlot: UseFactorySlot<N> = (name, fallback) =>
    useLocalComponent(slots?.[name] ?? fallback, fallback);
  return (
    <Slot
      outlet={outlet}
      owner={{ ...owner, useFactorySlot } as Owner<FactoryComponentPropsOf<N>>}
      {...options}
    />
  );
}

export function Slot<P extends object = SlotViewProps & Composition>({
  outlet,
  owner,
  core,
  entryKey = '',
  only,
  signal,
  fallback,
  place,
}: OutletProps<P>) {
  const scope = useContext(ViewScope);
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
        core={core}
        {...(owner ? { owner } : {})}
        {...(signal ? { parent: signal } : {})}
        {...(scope ? { ancestor: scope.signal } : {})}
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
