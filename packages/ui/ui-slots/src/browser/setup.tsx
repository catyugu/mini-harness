import { Service, type Context } from 'mini-harness/cordis';
import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { SlotRegistry } from './registry.ts';
import { Contribution, Slot } from './slot.tsx';

function Portals({ registry }: { registry: SlotRegistry }) {
  const portals = useSyncExternalStore(registry.subscribePortals, registry.getPortals);
  return portals.map((view) => createPortal(<Contribution {...view} />, view.target, view.id));
}

function setup(ctx: Context) {
  const registry = new SlotRegistry();
  ctx.provide('miniSlots', Service.track(registry));
  const outlet = ctx.miniSlots.declare('app.root', 'single');
  const report = (error: unknown) => {
    console.error('Browser view failed', error);
    ctx.emit('browser/error', error instanceof Error ? error : new Error(String(error)));
  };
  ctx.effect(() => {
    const host = document.getElementById('viewRoot');
    if (!host) throw new Error('Missing application view host');
    const root = createRoot(host, {
      onCaughtError: report,
      onUncaughtError: report,
      onRecoverableError: report,
    });
    root.render(
      <>
        <Slot outlet={outlet} />
        <Portals registry={registry} />
      </>,
    );
    return () => root.unmount();
  });
}

export default { inject: [], provide: ['miniSlots'], apply: setup };
