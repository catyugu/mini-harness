import type { Context, Plugin } from 'mini-harness/cordis';
import { HttpError, jsonObject, type RoutePort } from '@mini-harness/transport/routes';
import type { ConversationPermissions } from './shared/permissions.ts';

export const metadata = {
  browser: 'packages/conversation/tool-policy/src/browser/setup.js',
};

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessConversationPermissions', 'harnessSessions'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  const permissions: ConversationPermissions = ctx.harnessConversationPermissions;
  const { harnessChanges: changes, harnessSessions: sessions } = ctx;
  const path = '/api/sessions/:id/permissions';
  changes.register('conversation-permissions');
  ctx.on('conversation/permission-changed', (id) => changes.invalidate('conversation-permissions', id));
  routes.register('GET', path, ({ params }) => {
    sessions.assertAvailable(params.id);
    return permissions.effective(params.id);
  });
  routes.register('PATCH', path, async ({ params, body }) => {
    const { mode: permission } = jsonObject(await body());
    if (permission !== 'normal' && permission !== 'readOnly')
      throw new HttpError('invalid_input', 'Choose Normal or Read-only tool access');
    if (permission === 'normal' && permissions.effective(params.id) === 'inheritedReadOnly')
      throw new HttpError('conflict', 'Tool access is restricted by a parent conversation');
    permissions.set(params.id, permission);
    return permissions.effective(params.id);
  });
}
