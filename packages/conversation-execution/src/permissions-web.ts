import type { Context, Plugin } from 'mini-harness/cordis';
import { HttpError, type RoutePort } from '@mini-harness/transport/routes';
import type { ConversationPermissions } from './shared/permissions.ts';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import base, { metadata as baseMetadata } from './permission-policy.ts';

export const metadata: PluginInfo = {
  ...baseMetadata,
  browser: 'packages/conversation/src/browser/permissions.js',
  browserStyles: ['packages/conversation/src/browser/permissions.css'],
};

export default {
  ...base,
  apply(ctx, config) {
    base.apply(ctx, config);
    ctx.inject(
      ['harnessRoutes', 'harnessChanges', 'harnessConversationPermissions', 'harnessSessions'],
      setupRoutes,
    );
  },
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  const permissions: ConversationPermissions = ctx.harnessConversationPermissions;
  const { harnessChanges: changes, harnessSessions: sessions } = ctx;
  const path = '/api/sessions/:id/permissions';
  ctx.effect(() => changes.register('conversation-permissions'));
  ctx.on('conversation/permission-changed', (id) => changes.invalidate('conversation-permissions', id));
  ctx.effect(() =>
    routes.register('GET', path, ({ params }) => {
      sessions.assertAvailable(params.id);
      return permissions.get(params.id);
    }),
  );
  ctx.effect(() =>
    routes.register('PATCH', path, async ({ params, body }) => {
      const permission: unknown = (await body())?.permission;
      if (permission !== 'standard' && permission !== 'readOnly' && permission !== 'fullAccess')
        throw new HttpError('invalid_input', 'Choose Standard, Read-only or Full access permission');
      permissions.set(params.id, permission);
      return permission;
    }),
  );
}
