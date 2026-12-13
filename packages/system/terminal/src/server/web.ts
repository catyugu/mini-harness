import { terminalRemote } from '../index.ts';
import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import type {} from '@mini-harness/transport';

export default {
  inject: ['harnessRoutes', 'harnessTerminal'],
  apply(ctx: Context) {
    const routes = ctx.harnessRoutes;
    routes.expose(terminalRemote, { dialects: ctx.harnessTerminal.dialects });
  },
} satisfies Plugin.Object;
