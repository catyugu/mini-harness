import './style.css';
import { registerPermissionsView } from './permissions-view.tsx';
import type { Context } from 'mini-harness/cordis';
import type { ConversationPermission, EffectivePermission } from '@mini-harness/tool-policy/permissions';
import { permissionEndpoints } from '@mini-harness/tool-policy/endpoints';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { en, zh } from './locale.ts';

export interface PermissionsData {
  getSnapshot(): EffectivePermission | undefined;
  subscribe(listener: () => void): () => void;
  set(mode: ConversationPermission): Promise<void>;
}
declare module 'mini-harness/cordis' {
  interface Context {
    miniPermissions: PermissionsData;
  }
}

function setup(ctx: Context) {
  ctx.locale.register('permissions', { en, zh });
  const selection = ctx.miniSelection;
  const drafts = new Map<string, ConversationPermission>();
  const listeners = new Set<() => void>();
  const provider = createResourceProvider(
    {
      key: (id: string) => id,
      load: (id, signal) => remoteCall(ctx, permissionEndpoints.read, { id }, signal),
    },
    ctx.fiber.signal,
    (error) => ctx.logger.error(error),
  );
  const resource = provider.follow(ctx.miniSessions.current.identity, ctx.fiber.signal);
  const publish = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
  };
  ctx.effect(() => resource.subscribe(publish));
  ctx.effect(() => selection.subscribe(publish));
  ctx.effect(() => () => provider.dispose());
  const getSnapshot = () =>
    selection.activeConversation
      ? resource.getSnapshot().data
      : (drafts.get(selection.selectedWorkspace ?? '') ?? 'normal');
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
    if (options.permissions === drafts.get(workspace)) drafts.delete(workspace);
  });
  ctx.provide('miniPermissions', {
    getSnapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async set(mode) {
      const id = selection.activeConversation;
      if (id) {
        if (getSnapshot() === undefined) throw new Error(ctx.locale.bind('permissions')('modeUnavailable'));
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
  inject: ['miniSelection', 'miniSessions', 'miniProjections', 'locale'],
  provide: ['miniPermissions'],
  apply: setup,
};
