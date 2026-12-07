import { isDeepStrictEqual } from 'node:util';
import { DomainError } from '@mini-harness/platform/errors';
import type { BrowserBootstrap } from '@mini-harness/ui-runtime/bootstrap';
import { Service, type Context, type Fiber } from 'mini-harness/cordis';
import { entryFiber } from '@mini-harness/plugin-api/plugin-configuration';
import { eventStream } from '@mini-harness/transport/http';
import { browserPublication, publicConfig, type Asset } from './browser-assets.ts';

declare module 'mini-harness/cordis' {
  interface Context {
    harnessGateway: {
      bootstrap(): BrowserBootstrap;
      asset(pathname: string): Asset | undefined;
    };
  }
}

function projectionDomain(id: string) {
  return 'plugin:' + id.slice(id.lastIndexOf('/') + 1);
}

export function setup(ctx: Context) {
  const loader = ctx.harnessLoader;
  const changes = ctx.harnessChanges;
  let publication: ReturnType<typeof browserPublication> = { bootstrap: { ui: [] }, assets: new Map() };
  let queued = false;
  const signal = ctx.fiber.signal;
  function refresh(graphSettled = false) {
    if (loader.reconciling || signal.aborted) return;
    const next = browserPublication(ctx);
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
    if (id === undefined || id.startsWith('@')) return;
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
  ctx.on('loader/settled', () => refresh(true));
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
  ctx.provide('harnessGateway', { bootstrap, asset: (pathname) => publication.assets.get(pathname) });
  ctx.effect(() => ctx.harnessRoutes.register('GET', '/api/bootstrap', bootstrap));
  ctx.effect(() =>
    ctx.harnessRoutes.register('PATCH', '/api/settings/plugins/:id', async ({ body, params, signal }) => {
      const { id } = params;
      if (
        !publication.bootstrap.ui.some((entry) => entry.id === id) ||
        !loader.get(id)?.module?.plugin.Config
      )
        throw new DomainError('not_found', 'Plugin settings are unavailable');
      const config: unknown = await body();
      const fields = publicConfig(loader.get(id)?.module?.metadata);
      if (
        !config ||
        typeof config !== 'object' ||
        Array.isArray(config) ||
        Object.keys(config).some((key) => !fields.includes(key))
      )
        throw new DomainError('invalid_input', 'Only public plugin settings can be edited here');
      await ctx.harnessProfile.patchConfig([id], config as Record<string, unknown>, signal);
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
