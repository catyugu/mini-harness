import { Component, useCallback, useSyncExternalStore, type ReactElement } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { SlotName } from './api.ts';

class ViewBoundary extends Component<{ children: ReactElement }, { error: string | undefined }> {
  state: { error: string | undefined } = { error: undefined };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  render() {
    return this.state.error === undefined ? this.props.children : <p role="alert">{this.state.error}</p>;
  }
}

export function Slot({ registry, name }: { registry: Context['miniSlots']; name: SlotName }) {
  const subscribe = useCallback(
    (listener: () => void) => registry.subscribe(name, listener),
    [registry, name],
  );
  const entries = useSyncExternalStore(subscribe, () => registry.snapshot(name));
  return entries.map(({ id, view }) => <ViewBoundary key={id}>{view}</ViewBoundary>);
}
