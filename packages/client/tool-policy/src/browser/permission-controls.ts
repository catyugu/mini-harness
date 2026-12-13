import { registerPermissionsView } from './permissions-view.tsx';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { ConversationPermission } from '@mini-harness/tool-policy';
import { permissionEndpoints } from '@mini-harness/tool-policy';
import { remoteCall } from '@mini-harness/transport/client';
import { createResourceProvider } from '@mini-harness/ui-runtime';
import { createNotifier } from '@mini-harness/ui-runtime';
import { en, zh } from './locale.ts';

export function setup(ctx: Context) {
  ctx.locale.register('permissions', { en, zh });
  const selection = ctx.miniSelection;
  const drafts = new Map<string, ConversationPermission>();
  const { subscribe, notify: publish } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const provider = createResourceProvider(
    {
      key: (id: string) => id,
      load: (id, signal) => remoteCall(ctx, permissionEndpoints.read, { id }, signal),
    },
    ctx.fiber,
    (error) => ctx.logger.error(error),
  );
  ctx.effect(() => selection.subscribe(publish));

  ctx.miniProjections.register('conversation-permissions', {
    sync(_revision, reconnect, id) {
      return provider.invalidate((key) => reconnect || !id || key === id);
    },
  });
  ctx.on('conversation/draft-options', (workspace, options) => {
    const mode = drafts.get(workspace);
    if (mode !== undefined) options.permissions = mode;
  });
  ctx.on('conversation/created', (workspace, options) => {
    if (options.permissions === drafts.get(workspace) && drafts.delete(workspace)) publish();
  });
  ctx.provide('miniPermissions', {
    source: provider.source,
    draft: { getSnapshot: () => drafts.get(selection.selectedWorkspace ?? '') ?? 'normal', subscribe },
    async set(id, mode) {
      if (id) {
        await remoteCall(ctx, permissionEndpoints.write, { id, mode });
        await provider.invalidate((key) => key === id);
      } else if (selection.selectedWorkspace) {
        drafts.set(selection.selectedWorkspace, mode);
        publish();
      }
    },
  });
  ctx.inject(['miniSlots'], registerPermissionsView);
}

export default {
  inject: ['miniSelection', 'miniProjections', 'locale'],
  provide: ['miniPermissions'],
  apply: setup,
};

export const clientEndpoints = Object.values(permissionEndpoints);
