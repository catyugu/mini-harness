import { permissionRemote } from './index.ts';
import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import { HttpError, type RoutePort } from '@mini-harness/transport';
import type { ConversationPermissions } from './index.ts';

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessConversationPermissions', 'harnessSessions'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  const permissions: ConversationPermissions = ctx.harnessConversationPermissions;
  const { harnessChanges: changes, harnessSessions: sessions } = ctx;
  changes.register('conversation-permissions');
  ctx.on('conversation/permission-changed', (id) => changes.invalidate('conversation-permissions', id));
  routes.expose(permissionRemote, {
    read: ({ id }) => {
      sessions.assertAvailable(id);
      return permissions.effective(id);
    },
    write: ({ id, mode }) => {
      if (mode === 'normal' && permissions.effective(id) === 'inheritedReadOnly')
        throw new HttpError('conflict', 'Tool access is restricted by a parent conversation');
      permissions.set(id, mode);
      return permissions.effective(id);
    },
  });
}
