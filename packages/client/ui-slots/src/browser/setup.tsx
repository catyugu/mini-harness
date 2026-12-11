import { Service, type Context } from 'mini-harness/cordis';
import { createRoot } from 'react-dom/client';
import { SlotRegistry } from './registry.ts';
import { Slot } from './slot.tsx';
import { ChildSlots, rootScope } from './composition.ts';

function setup(ctx: Context) {
  const registry = new SlotRegistry(ctx.fiber.signal);
  ctx.provide('miniSlots', Service.track(registry));
  const outlet = registry.root;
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
    const dispose = ctx.once('loader/settled', () =>
      root.render(
        <ChildSlots value={{ children: [outlet], signal: outlet.signal, scope: rootScope }}>
          <Slot name="root" />
        </ChildSlots>,
      ),
    );
    return () => {
      dispose();
      root.unmount();
    };
  });
}

export default { inject: [], provide: ['miniSlots'], apply: setup };
