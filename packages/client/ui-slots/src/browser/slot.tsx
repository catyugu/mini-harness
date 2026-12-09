import { Component, useMemo, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import type { SlotOutlet } from './api.ts';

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

export function Slot({
  outlet,
  place,
}: {
  outlet: SlotOutlet;
  place?(items: readonly ReactElement[]): ReactNode;
}) {
  const views = useSyncExternalStore(outlet.subscribe, outlet.getSnapshot);
  const items = useMemo(
    () =>
      views.map(({ id, View, signal }) => (
        <ViewBoundary key={id}>
          <View signal={signal} />
        </ViewBoundary>
      )),
    [views],
  );
  return place ? place(items) : items;
}
