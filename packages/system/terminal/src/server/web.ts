import type { Context, Plugin } from 'mini-harness/cordis';
import type { RoutePort } from '@mini-harness/transport/routes';

export const metadata = { browser: 'packages/system/terminal/src/browser/setup.js' };

export default {
  inject: ['harnessRoutes', 'harnessTerminal'],
  apply(ctx: Context) {
    const routes: RoutePort = ctx.harnessRoutes;
    ctx.effect(() => routes.register('GET', '/api/shell/dialects', ctx.harnessTerminal.dialects));
  },
} satisfies Plugin.Object;
