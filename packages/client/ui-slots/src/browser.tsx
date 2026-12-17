import { Service, type Context } from '@mini-harness/cordis';
import { createRoot } from 'react-dom/client';
import { createSlotRegistry } from './browser/renderer.ts';
import { ViewBoundary } from './browser/slot.tsx';

function setup(ctx: Context) {
  const registry = createSlotRegistry(ctx);
  ctx.provide('miniSlots', Service.track(registry));
  ctx.miniSlots.declare('app.root', 'single', 'root');
  const report = (error: unknown, origin = 'root') => {
    console.error('Browser view failed: ' + origin, error);
    ctx.emit('browser/error', error instanceof Error ? error : new Error(String(error)));
  };
  ctx.effect(() => {
    const host = document.getElementById('viewRoot');
    if (!host) throw new Error('Missing application view host');
    const root = createRoot(host, {
      onCaughtError: (error, { errorBoundary }) =>
        report(error, errorBoundary instanceof ViewBoundary ? errorBoundary.props.origin : 'root'),
      onUncaughtError: (error) => report(error),
      onRecoverableError: (error) => report(error),
    });
    const dispose = ctx.once('loader/settled', () => root.render(registry.renderRoot()));
    return () => {
      dispose();
      root.unmount();
    };
  });
}

export default { provide: ['miniSlots'], apply: setup };
