import type { RoutePort } from '@mini-harness/transport';
import type { ProjectionPort } from '@mini-harness/projection-notices';
import { backgroundRemote } from '@mini-harness/background/shared';
import type { Plugin } from '@mini-harness/cordis';

const plugin: Plugin.Object = {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessBackground'],
  apply(ctx) {
    const routes: RoutePort = ctx.harnessRoutes;
    const changes: ProjectionPort = ctx.harnessChanges;
    const work = ctx.harnessBackground;
    changes.register('background');
    ctx.on('background/changed', (id) => changes.invalidate('background', id));
    routes.expose(backgroundRemote, {
      list: ({ id }) => work.list(id),
      output: ({ id, work: workId, after = 0 }) => work.output(id, workId, after),
      cancel: ({ id, work: workId }) => ({ cancelled: work.cancel(id, workId) }),
    });
  },
};

export default plugin;
