import {
  Component,
  createElement,
  createContext,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from 'react';
import { ScopeProvider, RenderScope, ViewScope, useViewSignal } from './composition.ts';
import { injectProps, observableHook } from './sources.ts';
import type { SlotCore } from './registry.ts';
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
  SlotViewProps,
  LocaleFace,
  SlotScope,
} from '../index.ts';
import type { SlotView, SlotOutlet } from './composition-types.ts';

const FactoryAncestry = createContext<ReadonlySet<string>>(new Set());
const emptySubscribe = () => () => {};
const emptyRevision = () => 0;

class AssemblyError extends Error {}
function assertNoPropOverlap(origin: string, provided: object, received: object) {
  for (const name of Object.keys(received))
    if (Object.hasOwn(provided, name))
      throw new AssemblyError(origin + " received duplicate prop '" + name + "'");
}
class HocContentError extends Error {
  constructor(readonly original: unknown) {
    super('HOC content failed', { cause: original });
  }
}
class HocContentBoundary extends Component<{ children: ReactNode }> {
  static getDerivedStateFromError(error: unknown): never {
    throw error instanceof HocContentError ? error : new HocContentError(error);
  }
  override render() {
    return this.props.children;
  }
}
class HocOutletBoundary extends Component<{ children: ReactNode }> {
  static getDerivedStateFromError(error: unknown): never {
    throw error instanceof HocContentError ? error.original : error;
  }
  override render() {
    return this.props.children;
  }
}

export class ViewBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode; origin: string; report?(error: unknown): void },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError(error: unknown) {
    if (error instanceof AssemblyError || error instanceof HocContentError) throw error;
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    this.props.report?.(error);
  }
  override render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}

type Composition = PropsRenderSlots & PropsRenderFactorySlots;
type Registration = Pick<SlotView, 'children' | 'signal' | 'registrant' | 'id'>;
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
        owner,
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
        caller: entry,
        owner,
        ...options,
      });
    };
    composition = { renderSlot, renderSlotChain, renderFactorySlot, ScopeProvider };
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
  locale,
  name,
}: {
  name: string;
  view: SlotView<P, unknown>;
  owner?: object;
  core: SlotCore;
  parent?: AbortSignal;
  ancestor?: AbortSignal;
  locale: LocaleFace | undefined;
}) {
  const resource = useContext(RenderScope);
  const scopeId = view.scope === 'root' ? undefined : resource;
  const signal = useViewSignal(view.signal, parent, ancestor);
  const composition = boundComposition(core, view);
  // Exclusive constructors occur only on Factory definitions. They create passive state; sources
  // acquire their effects on subscription, so discarded renders retain no external resource.
  const store = useMemo(() => (typeof view.store === 'function' ? view.store() : view.store), [view]);
  const injection = useMemo(() => {
    const args: unknown[] = view.scope === 'root' ? [] : [scopeId];
    if (store) args.push(store.actions);
    return injectProps(view.inject?.(...(args as never[])) ?? {});
  }, [view, scopeId, store]);
  const stored = useMemo(
    () => (store ? { useStore: observableHook(store), actions: store.actions } : {}),
    [store],
  );
  const subscription = useMemo(
    () =>
      view.locale && locale
        ? {
            subscribe: (notify: () => void) => locale.subscribe(notify),
            read: () => locale.getSnapshot().revision,
          }
        : undefined,
    [view, locale],
  );
  const revision = useSyncExternalStore(
    subscription?.subscribe ?? emptySubscribe,
    subscription?.read ?? emptyRevision,
  );
  const localized = useMemo(() => {
    if (!view.locale) return {};
    if (!locale) throw new AssemblyError('A localized view requires the locale service');
    const translate = locale.bind(view.locale);
    return {
      t: (...args: Parameters<typeof translate>) => translate(...args),
      text: (value: Parameters<LocaleFace['resolveText']>[0]) => locale.resolveText(value),
      formatError: (error: unknown) => locale.formatError(error),
    };
  }, [view, locale, revision]);
  const props = useMemo(() => {
    const kit = {
      ...composition,
      ...stored,
      ...localized,
      signal,
      ...(view.scope === 'root' ? {} : { scopeId }),
    };
    assertNoPropOverlap(name + ' inject', kit, injection);
    return { ...kit, ...injection };
  }, [composition, injection, stored, localized, signal, view.scope, scopeId, name]);
  assertNoPropOverlap(name + ' owner', props, owner ?? {});
  const scope = useMemo(
    () => (signal ? { ...composition, signal, locale, props, registration: view } : undefined),
    [composition, signal, locale, props, view],
  );
  if (!scope) return null;
  const View = view.View;
  return (
    <ViewScope value={scope}>
      <View {...({ ...owner, ...props } as P)} />
    </ViewScope>
  );
}

/** A blank optional scope adopts its first resource without losing the mounted view. */
function useScopeIdentity(scope: SlotScope | undefined, resource: string | undefined) {
  const [state, setState] = useState({ adopted: resource, epoch: 0 });
  let { adopted, epoch } = state;
  if (scope === 'optional-resource' && resource !== adopted) {
    if (adopted !== undefined) epoch++;
    adopted = resource;
    setState({ adopted, epoch });
  }
  if (scope === 'resource') return resource;
  if (scope === 'optional-resource') return epoch;
  return 'root';
}

type OutletProps<P extends object> = {
  outlet: SlotOutlet<P, unknown>;
  owner?: object;
  core: SlotCore;
  locale?: LocaleFace;
} & RenderSlotOptions &
  ChainRenderOptions & { children?: ReactNode };

function useLocalComponent<P extends object>(
  name: string,
  View: ComponentType<P>,
  Fallback: ComponentType<P>,
  core: SlotCore,
  caller: Registration,
  origin: string,
): ComponentType<P> {
  const scope = useContext(ViewScope);
  if (!scope) throw new AssemblyError('Local component is outside a Factory occurrence');
  const definition = scope.registration;
  const declared = definition.slots?.[name];
  if (!declared) throw new Error('Undeclared Factory local slot: ' + origin + ':' + name);
  return useMemo(
    () =>
      function LocalView(props: P) {
        const occurrence = useContext(ViewScope);
        const resource = useContext(RenderScope);
        const identity = useScopeIdentity(declared.scope, resource);
        if (!occurrence || occurrence.registration !== definition)
          throw new Error('Local component left its Factory occurrence: ' + origin);
        if (definition.signal.aborted)
          throw new Error('Local component belongs to a disposed Factory: ' + origin);
        if (declared.scope === 'resource' && resource === undefined)
          throw new AssemblyError('Strict resource local slot has no resource: ' + origin);
        const supplier = View === Fallback ? definition : caller;
        const { renderFactorySlot } = boundComposition(core, supplier);
        const provided = {
          ...occurrence.props,
          renderFactorySlot,
          ...(declared.scope === 'root' ? {} : { scopeId: resource }),
        };
        if (declared.scope === 'root') delete (provided as Record<string, unknown>).scopeId;
        assertNoPropOverlap(origin + ':' + name, provided, props);
        const localProps = { ...provided, ...props };
        const fallback = <Fallback {...localProps} />;
        return (
          <ViewBoundary
            key={identity}
            origin={origin + ':' + name + ' (' + (supplier.registrant ?? 'unknown') + ')'}
            fallback={View === Fallback ? null : fallback}
            report={(error) => core.reportFailure(origin + ':' + name, supplier, error, false)}
          >
            <View {...localProps} />
          </ViewBoundary>
        );
      },
    [View, Fallback, core, caller, definition, declared, origin, name],
  );
}

export function FactorySlot<N extends FactoryName>({
  outlet,
  owner,
  slots,
  core,
  caller,
  signal,
  fallback,
}: {
  outlet: SlotOutlet<FactoryComponentPropsOf<N>, unknown>;
  owner: FactoryInput<N>;
  core: SlotCore;
  caller: Registration;
} & FactoryRenderOptions<N>) {
  const parent = useContext(ViewScope);
  const ancestors = useContext(FactoryAncestry);
  const resource = useContext(RenderScope);
  const views = useSyncExternalStore(outlet.subscribe, outlet.getSnapshot);
  const definition = views[0];
  const identity = useScopeIdentity(outlet.scope, resource);
  const nextAncestors = useMemo(() => new Set(ancestors).add(outlet.name), [ancestors, outlet.name]);
  const useFactorySlot: UseFactorySlot<N> = (name, fallback) =>
    useLocalComponent(
      String(name),
      slots?.[name] ?? fallback,
      fallback,
      core,
      caller,
      outlet.name,
    ) as ReturnType<UseFactorySlot<N>>;
  if (!definition) return fallback;
  if (ancestors.has(outlet.name)) throw new Error('Recursive render of Factory: ' + outlet.name);
  if (definition.scope === 'resource' && resource === undefined)
    throw new AssemblyError('Strict resource Factory has no resource: ' + outlet.name);
  for (const name of Object.keys(slots ?? {}))
    if (!definition.slots?.[name])
      throw new Error('Undeclared Factory local slot: ' + outlet.name + ':' + name);
  return (
    <ViewBoundary
      key={definition.id + ':' + identity}
      origin={outlet.name}
      fallback={fallback}
      report={(error) => core.reportFailure(outlet.name, definition, error, false)}
    >
      <FactoryAncestry value={nextAncestors}>
        <MountedView
          name={outlet.name}
          view={definition}
          core={core}
          locale={parent?.locale}
          owner={{ ...owner, useFactorySlot }}
          {...(signal ? { parent: signal } : {})}
          {...(parent ? { ancestor: parent.signal } : {})}
        />
      </FactoryAncestry>
    </ViewBoundary>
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
  locale,
}: OutletProps<P>) {
  const scope = useContext(ViewScope);
  const resource = useContext(RenderScope);
  const views = useSyncExternalStore(outlet.subscribe, outlet.getSnapshot);
  const identity = useScopeIdentity(outlet.scope, resource);
  if (outlet.scope === 'resource' && resource === undefined)
    throw new AssemblyError('Strict resource slot has no resource: ' + outlet.name);
  if (!outlet.kind) return null;
  const crash = <span data-slot-error={outlet.name} />;
  let selected = views;
  if (outlet.kind === 'list' && only !== undefined) selected = views.filter((entry) => entry.key === only);
  else if (outlet.kind === 'keyed') {
    const keys = typeof entryKey === 'string' ? [entryKey] : (entryKey ?? ['']);
    selected = [];
    for (const key of keys) {
      const view = views.find((entry) => entry.key === key);
      if (view) {
        selected = [view];
        break;
      }
    }
  }
  function mount(view: SlotView<P, unknown>, props: object | undefined, failure: ReactNode, abdicate = true) {
    return (
      <ViewBoundary
        key={view.id + ':' + identity}
        origin={outlet.name + ' (' + (view.registrant ?? 'unknown') + ')'}
        fallback={failure}
        report={(error) => core.reportFailure(outlet.name, view, error, abdicate)}
      >
        <MountedView
          name={outlet.name}
          view={view}
          core={core}
          locale={scope?.locale ?? locale}
          {...(props ? { owner: props } : {})}
          {...(signal ? { parent: signal } : {})}
          {...(scope ? { ancestor: scope.signal } : {})}
        />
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
        core.reportFailure(outlet.name, view, error, false);
        continue;
      }
      if (matched === null) continue;
      elected = mount(view, { ...owner, matched }, overlay ? null : crash, false);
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
    if (!layers.length) return children;
    // Fixed component types and entry keys preserve a dispatch's instances on unrelated ledger changes.
    return (
      <HocOutletBoundary>
        {layers.reduceRight<ReactNode>(
          (inner, view) =>
            mount(
              view,
              { ...owner, children: <HocContentBoundary>{inner}</HocContentBoundary> },
              inner,
              false,
            ),
          children,
        )}
      </HocOutletBoundary>
    );
  }
  const items = selected.map((view) => mount(view, owner, crash));
  const failures = core.failedCells(outlet.name);
  if (outlet.kind === 'list')
    for (const key of failures.keys()) {
      if (only === undefined || only === key)
        items.push(<span key={'failed:' + key} data-slot-error={outlet.name} />);
    }
  if (place) return place(items);
  if (items.length) return items;
  const keys = typeof entryKey === 'string' ? [entryKey] : (entryKey ?? ['']);
  if (outlet.kind === 'single' ? failures.size > 0 : keys.some((key) => failures.has(key))) return crash;
  if (outlet.name === 'app.root') throw new AssemblyError('Application root has no registration');
  return fallback;
}
