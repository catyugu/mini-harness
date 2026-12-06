import { isDeepStrictEqual } from 'node:util';
import { DomainError } from '@mini-harness/platform/errors';
import type { BrowserBootstrap } from '@mini-harness/ui-runtime/bootstrap';
import { Service, type Context, type Fiber, type Plugin } from 'mini-harness/cordis';
import { entryFiber } from '@mini-harness/plugin-api/plugin-configuration';
import { eventStream } from '@mini-harness/transport/http';
import { browserPublication, type Asset } from './browser-assets.ts';
import { browserConfiguration } from './browser-config.ts';

declare module 'mini-harness/cordis' {
  interface Context {
    harnessGateway: {
      bootstrap(): BrowserBootstrap;
      asset(pathname: string): Asset | undefined;
      schema(id: string): Plugin.Base['Config'];
    };
  }
}

function projectionDomain(id: string) {
  return 'plugin:' + id.slice(id.lastIndexOf('/') + 1);
}

export function setup(ctx: Context) {
  const loader = ctx.harnessLoader;
  const changes = ctx.harnessChanges;
  const configuration = browserConfiguration();
  let publication: ReturnType<typeof browserPublication> = { bootstrap: { ui: [] }, assets: new Map() };
  let queued = false;
  const signal = ctx.fiber.signal;
  function refresh(graphSettled = false) {
    if (loader.reconciling || signal.aborted) return;
    const next = browserPublication(ctx, configuration.resolve);
    const changed = !isDeepStrictEqual(publication.bootstrap, next.bootstrap);
    publication = next;
    if (changed || graphSettled) changes.invalidate('plugins');
  }
  function refreshAfterStatus(fiber: Fiber) {
    const id = fiber.entry?.options.id;
    if (id === undefined || !ctx.harnessProfile.settings.plugins.some((option) => option.id === id)) return;
    if (queued || loader.reconciling) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      refresh();
    });
  }

  const projections = new Map<Fiber, () => void>();
  function track(fiber: Fiber) {
    const id = fiber.entry?.options.id;
    if (id === undefined) return;
    if (fiber.uid === null) {
      projections.get(fiber)?.();
      projections.delete(fiber);
    } else if (!projections.has(fiber)) {
      projections.set(fiber, changes.register(projectionDomain(id)));
    }
  }
  ctx.effect(() => changes.register('plugins'));
  ctx.effect(() => {
    for (const { fiber } of loader.values()) if (fiber) track(fiber);
    return () => {
      for (const release of projections.values()) release();
      projections.clear();
    };
  });
  ctx.on('internal/plugin', track, { global: true });
  ctx.on('internal/status', refreshAfterStatus, { global: true });
  ctx.on('profile/validate', configuration.validate);
  ctx.on('profile/graph-settled', () => refresh(true));
  ctx.provide(
    'harnessPluginChanges',
    Service.track({
      invalidate() {
        const caller = Service.caller(this);
        caller.fiber.signal.throwIfAborted();
        const id = entryFiber(caller)?.entry?.options.id;
        if (id !== undefined) changes.invalidate(projectionDomain(id));
      },
    }),
  );

  const bootstrap = () => structuredClone(publication.bootstrap);
  const schema = (id: string) => {
    const entry = ctx.harnessProfile.settings.plugins.find((item) => item.id === id);
    if (!entry || entry.disabled) return;
    return entry.module ? loader.get(id)?.module?.plugin.Config : configuration.schema(entry);
  };
  ctx.provide('harnessGateway', { bootstrap, asset: (pathname) => publication.assets.get(pathname), schema });
  ctx.effect(() => ctx.harnessRoutes.register('GET', '/api/bootstrap', bootstrap));
  ctx.effect(() =>
    ctx.harnessRoutes.register('PATCH', '/api/settings/plugins/:id', async ({ body, params, signal }) => {
      const { id } = params;
      if (!publication.bootstrap.ui.some((entry) => entry.id === id) || !schema(id))
        throw new DomainError('not_found', 'Plugin settings are unavailable');
      await ctx.harnessProfile.update({ plugins: [{ id, config: await body() }] }, signal);
      return { ok: true };
    }),
  );
  ctx.effect(() =>
    ctx.harnessRoutes.register('GET', '/api/changes', ({ response }) => {
      const { send } = eventStream(response);
      response.once('close', changes.subscribe(send));
      send(changes.snapshot());
    }),
  );
  refresh();
}
