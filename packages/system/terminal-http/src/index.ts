import { terminalRemote } from '@mini-harness/terminal';
import type { Context, Plugin } from '@mini-harness/cordis';
import type { RoutePort } from '@mini-harness/transport';

export default {
  inject: ['harnessRoutes', 'harnessTerminal'],
  apply(ctx: Context) {
    const routes: RoutePort = ctx.harnessRoutes;
    routes.expose(terminalRemote, { dialects: ctx.harnessTerminal.dialects });
  },
} satisfies Plugin.Object;
