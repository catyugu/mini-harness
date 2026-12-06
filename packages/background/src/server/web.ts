import type { Context, Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import type { RouteHandler } from '@mini-harness/transport/routes';
import base, { metadata as baseMetadata } from '../manifest.ts';

export const metadata: PluginInfo = {
  ...baseMetadata,
  browser: 'packages/background/src/browser/setup.js',
  browserStyles: ['packages/background/src/browser/style.css'],
};

export default {
  ...base,
  apply(ctx, config) {
    base.apply(ctx, config);
    ctx.inject(['harnessRoutes', 'harnessChanges', 'harnessBackground'], setupRoutes);
  },
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const { harnessRoutes: routes, harnessChanges: changes, harnessBackground: work } = ctx;
  const add = (method: string, path: string, handler: RouteHandler) =>
    ctx.effect(() => routes.register(method, '/api/sessions/:id/background' + path, handler));
  ctx.effect(() => changes.register('background'));
  ctx.on('background/changed', (id) => changes.invalidate('background', id));
  add('GET', '', ({ params }) => work.list(params.id));
  add('GET', '/:work/output', ({ params, url }) =>
    work.output(params.id, params.work, Number(url.searchParams.get('after') ?? 0)),
  );
  add('DELETE', '/:work', ({ params }) => ({ cancelled: work.cancel(params.id, params.work) }));
}
