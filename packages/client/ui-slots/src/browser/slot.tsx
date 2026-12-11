import {
  Component,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react';
import { ChildSlots, useViewSignal } from './composition.ts';
import type { SlotOutlet, SlotView, SlotViewProps } from './api.ts';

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
  parent,
  ancestor,
}: {
  view: SlotView<P, unknown>;
  owner?: Omit<P, 'signal'>;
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
      <View {...({ ...owner, signal: scope.signal } as P)} />
    </ChildSlots>
  );
}

export function Slot<P extends object = SlotViewProps>({
  outlet,
  owner,
  entryKey,
  signal,
  fallback,
  place,
}: {
  outlet: SlotOutlet<P, unknown>;
  owner?: Omit<P, 'signal'>;
  entryKey?: string;
  signal?: AbortSignal;
  fallback?: ReactNode;
  place?(items: readonly ReactElement[]): ReactNode;
}) {
  const permitted = useContext(ChildSlots);
  const children = typeof permitted?.children === 'function' ? permitted.children() : permitted?.children;
  if (children && !children.includes(outlet.name)) throw new Error('Undeclared child slot: ' + outlet.name);
  const views = useSyncExternalStore(outlet.subscribe, outlet.getSnapshot);
  const items = views
    .filter((view) => outlet.kind !== 'keyed' || view.key === (entryKey ?? ''))
    .map((view) => (
      <ViewBoundary key={view.id} fallback={fallback}>
        <MountedView
          view={view}
          {...(owner ? { owner } : {})}
          {...(signal ? { parent: signal } : {})}
          {...(permitted ? { ancestor: permitted.signal } : {})}
        />
      </ViewBoundary>
    ));
  return place ? place(items) : items;
}
