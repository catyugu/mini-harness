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
  ChainRenderOptions,
  RenderSlot,
  RenderSlotChain,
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
    const render = <N extends SlotName>(
      name: N,
      owner: SlotRenderOwner<N>,
      chain: boolean,
      options?: RenderSlotOptions & ChainRenderOptions & { children?: ReactNode },
    ) => {
      if (entry.signal.aborted) throw new Error('Render from a disposed Slot registration: ' + name);
      if (!Object.hasOwn(entry.children, name)) throw new Error('Undeclared child slot: ' + name);
      if ((entry.children[name]?.kind === 'chain') !== chain)
        throw new Error('Incorrect chain dispatch: ' + name);
      return createElement(Slot<SlotComponentPropsOf<N>>, {
        core,
        outlet: core.outlet<SlotComponentPropsOf<N>, unknown>(name),
        owner: owner as Owner<SlotComponentPropsOf<N>>,
        ...options,
      });
    };
    const renderSlot: RenderSlot = (name, owner, options) => render(name, owner, false, options);
    const renderSlotChain: RenderSlotChain = (name, owner, options) => render(name, owner, true, options);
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
    composition = { renderSlot, renderSlotChain, renderFactorySlot };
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
} & RenderSlotOptions &
  ChainRenderOptions & { children?: ReactNode };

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
  entryKey,
  only,
  signal,
  fallback,
  place,
  children,
  overlay,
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
    const keys = typeof entryKey === 'string' ? [entryKey] : (entryKey ?? ['']);
    selected = [];
    for (const key of keys) {
      const view = views.find((entry) => entry.key === key);
      if (!view) continue;
      selected = [view];
      break;
    }
  }
  function mount(view: SlotView<P, unknown>, props: Owner<P> | undefined, failure: ReactNode) {
    const mounted = (
      <MountedView
        view={view}
        core={core}
        {...(props ? { owner: props } : {})}
        {...(signal ? { parent: signal } : {})}
        {...(scope ? { ancestor: scope.signal } : {})}
      />
    );
    return (
      <ViewBoundary key={view.id} fallback={failure}>
        {factory ? <FactoryAncestry value={nextAncestors}>{mounted}</FactoryAncestry> : mounted}
      </ViewBoundary>
    );
  }
  if (outlet.kind === 'chain') {
    let elected: ReactNode = null;
    for (const view of views) {
      let matched: unknown;
      try {
        matched = view.select!(owner ?? {});
      } catch (error) {
        console.error('Chain selector failed: ' + outlet.name + ' (' + view.registrant + ')', error);
        continue;
      }
      if (matched === null) continue;
      elected = mount(view, { ...owner, matched } as Owner<P>, overlay ? null : fallback);
      break;
    }
    if (!overlay) return elected ?? fallback;
    return (
      <>
        <div style={{ display: elected === null ? 'contents' : 'none' }}>{fallback}</div>
        {elected}
      </>
    );
  }
  if (outlet.kind === 'hoc') {
    const exact = new Set(
      views
        .filter((view) => view.dispatchKey !== undefined && view.dispatchKey === entryKey)
        .map((view) => view.key),
    );
    const layers = views.filter((view) =>
      view.dispatchKey === undefined ? !exact.has(view.key) : view.dispatchKey === entryKey,
    );
    return layers.reduceRight<ReactNode>(
      (inner, view) => mount(view, { ...owner, children: inner } as Owner<P>, inner),
      children,
    );
  }
  const items = selected.map((view) => mount(view, owner, fallback));
  if (place) return place(items);
  return items.length ? items : fallback;
}
