import { terminalEndpoints } from '../shared/endpoints.ts';
import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import type { RoutePort } from '@mini-harness/transport/routes';

export default {
  inject: ['harnessRoutes', 'harnessTerminal'],
  apply(ctx: Context) {
    const routes: RoutePort = ctx.harnessRoutes;
    routes.register(terminalEndpoints.dialects, ctx.harnessTerminal.dialects);
  },
} satisfies Plugin.Object;
