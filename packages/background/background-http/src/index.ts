import { backgroundRemote } from '@mini-harness/background';
import type { Context, Plugin } from '@mini-harness/cordis';

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessBackground'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const { harnessRoutes: routes, harnessChanges: changes, harnessBackground: work } = ctx;
  changes.register('background');
  ctx.on('background/changed', (id) => changes.invalidate('background', id));
  routes.expose(backgroundRemote, {
    list: ({ id }) => work.list(id),
    output: ({ id, work: workId, after = 0 }) => work.output(id, workId, after),
    cancel: ({ id, work: workId }) => ({
      cancelled: work.cancel(id, workId),
    }),
  });
}
