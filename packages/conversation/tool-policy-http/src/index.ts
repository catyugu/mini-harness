import { permissionRemote } from '@mini-harness/tool-policy';
import type { Context, Plugin } from '@mini-harness/cordis';
import { DomainError } from '@mini-harness/operation-error';
import type { ProfileScopes } from '@mini-harness/scopes';

export default {
  inject: [
    'harnessRoutes',
    'harnessChanges',
    'harnessConversationPermissions',
    'harnessSessions',
    'harnessProfileScopes',
  ],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const routes = ctx.harnessRoutes;
  const scopes: ProfileScopes = ctx.harnessProfileScopes;
  const { harnessChanges: changes, harnessSessions: sessions } = ctx;

  async function selected(id: string, signal: AbortSignal) {
    sessions.assertAvailable(id);
    const permissions = (await scopes.resolve(`session:${id}`, signal)).get('harnessConversationPermissions');
    if (!permissions) throw new DomainError('unavailable', 'Tool permission policy is unavailable');
    return permissions;
  }

  changes.register('conversation-permissions');
  ctx.on('conversation/permission-changed', (id) => changes.invalidate('conversation-permissions', id));
  routes.expose(permissionRemote, {
    read: async ({ id }, { signal }) => (await selected(id, signal)).effective(id),
    write: async ({ id, mode }, { signal }) => {
      const permissions = await selected(id, signal);
      if (mode === 'normal' && permissions.effective(id) === 'inheritedReadOnly')
        throw new DomainError('conflict', 'Tool access is restricted by a parent conversation');
      permissions.set(id, mode);
      return permissions.effective(id);
    },
  });
}
