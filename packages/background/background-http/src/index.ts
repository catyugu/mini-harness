import type { RoutePort } from '@mini-harness/transport';
import type { ProjectionPort } from '@mini-harness/projection-notices';
import { backgroundRemote } from '@mini-harness/background/shared';
import type { Context, Plugin } from '@mini-harness/cordis';

const plugin: Plugin.Object = {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessBackground'],
  apply(
    ctx: Pick<Context, 'on' | 'harnessBackground'> & {
      harnessRoutes: Pick<RoutePort, 'expose'>;
      harnessChanges: Pick<ProjectionPort, 'register' | 'invalidate'>;
    },
  ) {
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
  },
};

export default plugin;
