import type { SessionChange } from '@mini-harness/sessions';
import type { RoutePort } from '@mini-harness/transport';
import type { ProjectionPort } from '@mini-harness/projection-notices';
import { contextRemote } from '@mini-harness/context-management/shared';
import type { Plugin } from '@mini-harness/cordis';

const plugin: Plugin.Object = {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessContextManagement'],
  apply(ctx) {
    const routes: RoutePort = ctx.harnessRoutes;
    const changes: ProjectionPort = ctx.harnessChanges;
    const context = ctx.harnessContextManagement;
    changes.register('context-management');
    ctx.on('loader/settled', () => changes.invalidate('context-management'));
    ctx.on('session/changed', ({ id, commit }: SessionChange) => {
      if (commit) changes.invalidate('context-management', id);
    });
    routes.expose(contextRemote, {
      compact: async ({ id }) => ({ outcome: await context.compact(id) }),
      read: ({ id }) => context.inspect(id),
      write: ({ id, settings }) => {
        context.configure(id, settings);
        return { ok: true as const };
      },
    });
  },
};

export default plugin;
