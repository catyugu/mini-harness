import type { Context, Plugin } from 'mini-harness/cordis';
import { approvalEndpoints as endpoints } from './shared/endpoints.ts';
import type {} from '@mini-harness/transport/routes';

function setup(ctx: Context) {
  const {
    harnessRoutes: routes,
    harnessChanges: changes,
    harnessApprovals: approvals,
    harnessSessions: sessions,
  } = ctx;
  changes.register('approvals');
  changes.register('approval-mode');
  ctx.on('approval/changed', (id) => changes.invalidate('approvals', id));
  ctx.on('approval/mode-changed', (id) => changes.invalidate('approval-mode', id));
  routes.register(endpoints.list, () => ({ approvals: approvals.list(), time: Date.now() }));
  routes.register(endpoints.decide, ({ id, choice }) => {
    approvals.decide(id, choice);
    return { ok: true as const };
  });
  routes.register(endpoints.readMode, ({ id }) => {
    sessions.assertAvailable(id);
    return approvals.getMode(id);
  });
  routes.register(endpoints.writeMode, ({ id, mode }) => {
    approvals.setMode(id, mode);
    return mode;
  });
}

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessApprovals', 'harnessSessions'],
  apply: setup,
} satisfies Plugin.Object;
