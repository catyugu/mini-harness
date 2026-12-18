import type { RoutePort } from '@mini-harness/transport';
import type { Context, Plugin } from '@mini-harness/cordis';
import { terminalRemote } from './shared.ts';

export default {
  inject: ['harnessRoutes', 'harnessTerminal'],
  apply({
    harnessRoutes,
    harnessTerminal,
  }: Pick<Context, 'harnessTerminal'> & { harnessRoutes: Pick<RoutePort, 'expose'> }) {
    harnessRoutes.expose(terminalRemote, { dialects: harnessTerminal.dialects });
  },
} satisfies Plugin.Object;
