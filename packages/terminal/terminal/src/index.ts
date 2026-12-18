import type { Plugin } from '@mini-harness/cordis';
import { terminalRemote } from './shared.ts';

export default {
  inject: ['harnessRoutes', 'harnessTerminal'],
  apply(ctx) {
    ctx.harnessRoutes.expose(terminalRemote, { dialects: ctx.harnessTerminal.dialects });
  },
} satisfies Plugin.Object;
