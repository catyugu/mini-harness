import type { Context, Plugin } from 'mini-harness/cordis';
import type { RoutePort } from '@mini-harness/transport/routes';

export const metadata = {
  browser: 'packages/context-management/src/browser/setup.js',
  browserStyles: ['packages/context-management/src/browser/style.css'],
};

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessContextManagement'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  const { harnessChanges: changes, harnessContextManagement: context } = ctx;
  ctx.effect(() => changes.register('context-management'));
  ctx.on('loader/settled', () => changes.invalidate('context-management'));
  ctx.on('session/changed', ({ id, commit }) => {
    if (commit) changes.invalidate('context-management', id);
  });
  ctx.effect(() =>
    routes.register('POST', '/api/sessions/:id/compact', async ({ params }) => ({
      compacted: await context.compact(params.id),
    })),
  );
  ctx.effect(() =>
    routes.register('GET', '/api/sessions/:id/context', ({ params }) => context.inspect(params.id)),
  );
  ctx.effect(() =>
    routes.register('PUT', '/api/sessions/:id/context', async ({ params, body }) => {
      context.configure(params.id, await body());
      return { ok: true };
    }),
  );
}
