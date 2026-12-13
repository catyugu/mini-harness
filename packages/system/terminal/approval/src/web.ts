import type { Context, Plugin } from '@mini-harness/cordis';
import { approvalRemote } from './index.ts';
import type { RoutePort } from '@mini-harness/transport';

function setup(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  const { harnessChanges: changes, harnessApprovals: approvals, harnessSessions: sessions } = ctx;
  changes.register('approvals');
  changes.register('approval-mode');
  ctx.on('approval/changed', (id) => changes.invalidate('approvals', id));
  ctx.on('approval/mode-changed', (id) => changes.invalidate('approval-mode', id));
  routes.expose(approvalRemote, {
    list: approvals.list,
    decide: ({ id, choice }) => {
      approvals.decide(id, choice);
      return { ok: true as const };
    },
    readMode: ({ id }) => {
      sessions.assertAvailable(id);
      return approvals.getMode(id);
    },
    writeMode: ({ id, mode }) => {
      approvals.setMode(id, mode);
      return mode;
    },
  });
}

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessApprovals', 'harnessSessions'],
  apply: setup,
} satisfies Plugin.Object;
