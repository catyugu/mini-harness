import type { Context, Plugin } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import type { RoutePort } from '@mini-harness/transport/routes';
import base, { metadata as baseMetadata } from '../manifest.ts';

export const metadata: PluginInfo = {
  ...baseMetadata,
  browser: 'packages/terminal/src/browser/setup.js',
  browserStyles: ['packages/terminal/src/browser/style.css'],
};

export default {
  ...base,
  apply(ctx, config) {
    base.apply(ctx, config);
    ctx.inject(['harnessRoutes', 'harnessChanges', 'harnessTerminal'], setupRoutes);
  },
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  const { harnessChanges: changes, harnessTerminal: terminal } = ctx;
  ctx.effect(() => changes.register('shell-approvals'));
  ctx.on('shell/approvals-changed', (id) => changes.invalidate('shell-approvals', id));
  ctx.effect(() => routes.register('GET', '/api/shell/dialects', terminal.dialects));
  ctx.effect(() => routes.register('GET', '/api/shell/approvals', terminal.approvals.list));
  ctx.effect(() =>
    routes.register('POST', '/api/shell/approvals', async ({ body }) => {
      const input = (await body()) as { id?: unknown; choice?: unknown } | null;
      if (typeof input?.id !== 'string')
        throw new DomainError('invalid_input', 'Choose an approval decision');
      terminal.approvals.decide(input.id, input.choice);
      return { ok: true };
    }),
  );
  ctx.effect(() =>
    routes.register('DELETE', '/api/sessions/:id/shell/approved-commands', async ({ params }) => {
      await terminal.approvals.revoke(params.id);
      return { ok: true };
    }),
  );
}
