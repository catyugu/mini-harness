import { backgroundEndpoints as endpoints } from '../shared/endpoints.ts';
import type { Context, Plugin } from '@catyugu/mini-harness/cordis';

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessBackground'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const { harnessRoutes: routes, harnessChanges: changes, harnessBackground: work } = ctx;
  changes.register('background');
  ctx.on('background/changed', (id) => changes.invalidate('background', id));
  routes.register(endpoints.list, ({ id }) => work.list(id));
  routes.register(endpoints.output, ({ id, work: workId, after = 0 }) => work.output(id, workId, after));
  routes.register(endpoints.cancel, ({ id, work: workId }) => ({
    cancelled: work.cancel(id, workId),
  }));
}
