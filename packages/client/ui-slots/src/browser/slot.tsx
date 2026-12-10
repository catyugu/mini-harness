import {
  Component,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react';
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
}: {
  view: SlotView<P>;
  owner?: Omit<P, 'signal'>;
  parent?: AbortSignal;
}) {
  const lifetime = useMemo(() => new AbortController(), []);
  const signal = useMemo(
    () => AbortSignal.any([view.signal, lifetime.signal, ...(parent ? [parent] : [])]),
    [view.signal, lifetime, parent],
  );
  useEffect(() => () => lifetime.abort(), [lifetime]);
  const View = view.View;
  return <View {...({ ...owner, signal } as P)} />;
}

export function Slot<P extends object = SlotViewProps>({
  outlet,
  owner,
  entryKey,
  signal,
  fallback,
  place,
}: {
  outlet: SlotOutlet<P>;
  owner?: Omit<P, 'signal'>;
  entryKey?: string;
  signal?: AbortSignal;
  fallback?: ReactNode;
  place?(items: readonly ReactElement[]): ReactNode;
}) {
  const views = useSyncExternalStore(outlet.subscribe, outlet.getSnapshot);
  const items = views
    .filter((view) => outlet.kind !== 'keyed' || view.key === entryKey)
    .map((view) => (
      <ViewBoundary key={view.id} fallback={fallback}>
        <MountedView view={view} {...(owner ? { owner } : {})} {...(signal ? { parent: signal } : {})} />
      </ViewBoundary>
    ));
  return place ? place(items) : items;
}
