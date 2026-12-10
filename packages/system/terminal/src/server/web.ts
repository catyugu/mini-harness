import type { Context, Plugin } from 'mini-harness/cordis';
import type { RoutePort } from '@mini-harness/transport/routes';

export default {
  inject: ['harnessRoutes', 'harnessTerminal'],
  apply(ctx: Context) {
    const routes: RoutePort = ctx.harnessRoutes;
    routes.register('GET', '/api/shell/dialects', ctx.harnessTerminal.dialects);
  },
} satisfies Plugin.Object;
