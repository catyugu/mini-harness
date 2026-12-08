import { Component, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import type { SlotOutlet, SlotView } from './api.ts';

export class ViewBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) return this.props.fallback ?? null;
    return this.props.children;
  }
}

function Contribution({ View, signal }: SlotView) {
  return (
    <ViewBoundary>
      <View signal={signal} />
    </ViewBoundary>
  );
}

export function Slot({
  outlet,
  place,
}: {
  outlet: SlotOutlet;
  place?(items: readonly ReactElement[]): ReactNode;
}) {
  const views = useSyncExternalStore(outlet.subscribe, outlet.getSnapshot);
  const items = views.map((view) => <Contribution key={view.id} {...view} />);
  return place ? place(items) : items;
}
