import type { Context, Plugin } from 'mini-harness/cordis';

export const metadata = {
  browser: 'packages/background/src/browser/setup.js',
  browserStyles: ['packages/background/src/browser/style.css'],
};

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessBackground'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const { harnessRoutes: routes, harnessChanges: changes, harnessBackground: work } = ctx;
  changes.register('background');
  ctx.on('background/changed', (id) => changes.invalidate('background', id));
  routes.register('GET', '/api/sessions/:id/background', ({ params }) => work.list(params.id));
  routes.register('GET', '/api/sessions/:id/background/:work/output', ({ params, url }) =>
    work.output(params.id, params.work, Number(url.searchParams.get('after') ?? 0)),
  );
  routes.register('DELETE', '/api/sessions/:id/background/:work', ({ params }) => ({
    cancelled: work.cancel(params.id, params.work),
  }));
}
