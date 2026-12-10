import './style.css';
import { registerPermissionsView } from './permissions-view.tsx';
import type { Context } from 'mini-harness/cordis';
import type { ConversationPermission, EffectivePermission } from '@mini-harness/tool-policy/permissions';
import { permissionEndpoints } from '@mini-harness/tool-policy/endpoints';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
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
  let current: EffectivePermission | undefined;
  let reading: AbortController | undefined;
  const publish = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
  };
  const getSnapshot = () =>
    selection.activeConversation ? current : (drafts.get(selection.selectedWorkspace ?? '') ?? 'normal');
  async function refresh() {
    reading?.abort();
    const id = selection.activeConversation;
    if (!id) return;
    reading = new AbortController();
    const signal = AbortSignal.any([ctx.fiber.signal, selection.signal, reading.signal]);
    try {
      const mode = await remoteCall(ctx, permissionEndpoints.read, { id }, signal);
      if (!signal.aborted) {
        current = mode;
        publish();
      }
    } catch (error) {
      if (!signal.aborted) {
        current = undefined;
        publish();
        ctx.emit('conversation/feedback', error);
      }
    }
  }
  ctx.on('selection/changed', () => {
    current = undefined;
    publish();
    void refresh();
  });
  ctx.miniProjections.register('conversation-permissions', {
    sync(_revision, reconnect, id) {
      if (reconnect || !id || selection.activeConversation === id) return refresh();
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
        const visit = selection.signal;
        const accepted = await remoteCall(ctx, permissionEndpoints.write, { id, mode }, visit);
        if (!visit.aborted) {
          reading?.abort();
          current = accepted;
          publish();
        }
      } else if (selection.selectedWorkspace) {
        drafts.set(selection.selectedWorkspace, mode);
        publish();
      }
    },
  });
  void refresh();
  ctx.inject(['miniSlots'], registerPermissionsView);
}
export default {
  inject: ['miniSelection', 'miniProjections', 'locale'],
  provide: ['miniPermissions'],
  apply: setup,
};
