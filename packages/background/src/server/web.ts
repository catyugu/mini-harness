import type { Plugin } from 'mini-harness/cordis';
import type { RouteHandler } from '@mini-harness/transport/routes';

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessBackground'],
  apply(ctx) {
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
  },
} satisfies Plugin.Object;
