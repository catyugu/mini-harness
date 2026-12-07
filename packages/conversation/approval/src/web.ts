import type { Context, Plugin } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import type {} from '@mini-harness/transport/routes';

export const metadata = { browser: 'packages/conversation/approval/src/browser/setup.js' };

function setup(ctx: Context) {
  const {
    harnessRoutes: routes,
    harnessChanges: changes,
    harnessApprovals: approvals,
    harnessSessions: sessions,
  } = ctx;
  ctx.effect(() => changes.register('approvals'));
  ctx.effect(() => changes.register('approval-mode'));
  ctx.on('approval/changed', (id) => changes.invalidate('approvals', id));
  ctx.on('approval/mode-changed', (id) => changes.invalidate('approval-mode', id));
  ctx.effect(() => routes.register('GET', '/api/approvals', approvals.list));
  ctx.effect(() =>
    routes.register('POST', '/api/approvals', async ({ body }) => {
      const input = (await body()) as { id?: unknown; choice?: unknown } | null;
      if (typeof input?.id !== 'string')
        throw new DomainError('invalid_input', 'Choose an approval decision');
      approvals.decide(input.id, input.choice);
      return { ok: true };
    }),
  );
  ctx.effect(() =>
    routes.register('DELETE', '/api/sessions/:id/approvals', async ({ params }) => {
      await approvals.revoke(params.id);
      return { ok: true };
    }),
  );
  const path = '/api/sessions/:id/approval-mode';
  ctx.effect(() =>
    routes.register('GET', path, ({ params }) => {
      sessions.assertAvailable(params.id);
      return approvals.getMode(params.id);
    }),
  );
  ctx.effect(() =>
    routes.register('PATCH', path, async ({ params, body }) => {
      const mode: unknown = (await body())?.mode;
      if (mode !== 'standard' && mode !== 'automatic')
        throw new DomainError('invalid_input', 'Choose Standard or Automatic approval');
      approvals.setMode(params.id, mode);
      return mode;
    }),
  );
}

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessApprovals', 'harnessSessions'],
  apply: setup,
} satisfies Plugin.Object;
