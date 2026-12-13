import { contextRemote } from '../index.ts';
import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import type { RoutePort } from '@mini-harness/transport';

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessContextManagement'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  const { harnessChanges: changes, harnessContextManagement: context } = ctx;
  changes.register('context-management');
  ctx.on('loader/settled', () => changes.invalidate('context-management'));
  ctx.on('session/changed', ({ id, commit }) => {
    if (commit) changes.invalidate('context-management', id);
  });
  routes.expose(contextRemote, {
    compact: async ({ id }) => ({ compacted: await context.compact(id) }),
    read: ({ id }) => context.inspect(id),
    write: ({ id, settings }) => {
      context.configure(id, settings);
      return { ok: true as const };
    },
  });
}
