import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { DomainError } from '@mini-harness/platform/errors';
import type { BrowserProfile } from '@mini-harness/ui-runtime/bootstrap';
import type { Context, Fiber } from 'mini-harness/cordis';
import { eventStream } from '@mini-harness/transport/http';
import { browserPublication, publicConfig, type Asset } from './browser-assets.ts';

declare module 'mini-harness/cordis' {
  interface Context {
    harnessGateway: {
      bootstrap(): BrowserProfile;
      asset(pathname: string): Asset | undefined;
    };
  }
}

export function setup(ctx: Context) {
  const epoch = randomUUID();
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

  ctx.effect(() => changes.register('plugins'));
  ctx.on('internal/status', refreshAfterStatus, { global: true });
  ctx.on('loader/settled', () => refresh(true));

  const bootstrap = (): BrowserProfile =>
    structuredClone({ ...publication.bootstrap, epoch, revision: changes.snapshot().revisions.plugins ?? 0 });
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
      return bootstrap();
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
