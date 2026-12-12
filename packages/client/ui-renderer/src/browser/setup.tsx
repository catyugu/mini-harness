import { Service, type Context } from 'mini-harness/cordis';
import { createRoot } from 'react-dom/client';
import { SlotRegistry } from './renderer.ts';
import { Slot } from './slot.tsx';

function setup(ctx: Context) {
  const registry = new SlotRegistry(ctx);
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
    const dispose = ctx.once('loader/settled', () => root.render(<Slot outlet={outlet} />));
    return () => {
      dispose();
      root.unmount();
    };
  });
}

export default { inject: [], provide: ['miniSlots'], apply: setup };
