import { Component, useSyncExternalStore, type ReactNode } from 'react';
import type { SlotOutlet, SlotView } from './api.ts';

class ViewBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) return null;
    return this.props.children;
  }
}

export function Contribution({ View, signal }: SlotView) {
  return (
    <ViewBoundary>
      <View signal={signal} />
    </ViewBoundary>
  );
}

export function Slot({ outlet }: { outlet: SlotOutlet }) {
  const views = useSyncExternalStore(outlet.subscribe, outlet.getSnapshot);
  return views.map((view) => <Contribution key={view.id} {...view} />);
}
