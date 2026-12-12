import { randomUUID } from 'node:crypto';
import { profileEntries } from '@mini-harness/plugin-api/configuration';
import { isDeepStrictEqual } from 'node:util';
import type { BrowserProfile } from '@mini-harness/transport/client-bootstrap';
import type { Context, Fiber } from '@catyugu/mini-harness/cordis';
import { bootstrapEndpoint } from '@mini-harness/transport/client-bootstrap';
import { changesEndpoint } from '@mini-harness/transport/projection-notice';
import { browserPublication, type Asset } from './browser-assets.ts';

declare module '@catyugu/mini-harness/cordis' {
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
  let publication: ReturnType<typeof browserPublication> = {
    bootstrap: { ui: [], settings: {} },
    assets: new Map(),
  };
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
    if (
      id === undefined ||
      !profileEntries(ctx.harnessProfile.settings.plugins).some((option) => option.id === id)
    )
      return;
    if (queued || loader.reconciling) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      refresh();
    });
  }

  changes.register('plugins');
  ctx.on('internal/status', refreshAfterStatus, { global: true });
  ctx.on('loader/settled', () => refresh(true));

  const bootstrap = (): BrowserProfile =>
    structuredClone({ ...publication.bootstrap, epoch, revision: changes.snapshot().revisions.plugins ?? 0 });
  ctx.provide('harnessGateway', { bootstrap, asset: (pathname) => publication.assets.get(pathname) });
  ctx.harnessRoutes.register(bootstrapEndpoint, bootstrap);
  ctx.harnessRoutes.register(changesEndpoint, (_, { stream, response }) => {
    response.once('close', changes.subscribe(stream.send));
    stream.send(changes.snapshot());
    return stream.closed;
  });
  refresh();
}
