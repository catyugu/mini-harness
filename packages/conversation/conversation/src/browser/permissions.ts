import type { Context } from 'mini-harness/cordis';
import type { ConversationPermission } from '@mini-harness/conversation-execution/permissions';
import { browserRequest, payload } from '@mini-harness/ui-runtime/http';

export interface PermissionsData {
  get(): ConversationPermission | undefined;
  set(mode: ConversationPermission): Promise<void>;
  subscribe(listener: () => void, signal: AbortSignal): void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniPermissions: PermissionsData;
  }
}

function setup(ctx: Context) {
  const selection = ctx.miniSelection;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const draftModes = new Map<string, ConversationPermission>();
  const changes = new EventTarget();
  let persisted: { visit: AbortSignal; mode: ConversationPermission } | undefined;
  let revision = 0;
  const path = (id: string) => '/sessions/' + encodeURIComponent(id) + '/permissions';
  const changed = () => changes.dispatchEvent(new Event('change'));
  function permission() {
    const id = selection.activeConversation;
    if (id) return persisted?.visit === selection.signal ? persisted.mode : undefined;
    const workspace = selection.selectedWorkspace;
    return (workspace && draftModes.get(workspace)) || 'standard';
  }
  async function setPermission(mode: ConversationPermission) {
    const id = selection.activeConversation;
    if (id) {
      if (permission() === undefined) throw new Error('Conversation permissions are unavailable');
      const visit = selection.signal;
      await browserRequest(ctx, path(id), payload('PATCH', { permission: mode }));
      if (!visit.aborted) await refresh();
    } else if (selection.selectedWorkspace) {
      draftModes.set(selection.selectedWorkspace, mode);
      changed();
    }
  }
  async function refresh() {
    const id = selection.activeConversation;
    if (!id) return;
    const visit = selection.signal;
    const signal = AbortSignal.any([ctx.fiber.signal, visit]);
    const request = ++revision;
    try {
      const mode = await browserRequest<ConversationPermission>(ctx, path(id), { signal });
      if (!signal.aborted && request === revision) {
        persisted = { visit, mode };
        changed();
      }
    } catch (error) {
      if (!signal.aborted && request === revision) {
        persisted = undefined;
        changed();
        throw error;
      }
    }
  }
  let visit: AbortSignal | undefined;
  function selected() {
    if (visit === selection.signal) return;
    const current = (visit = selection.signal);
    persisted = undefined;
    changed();
    void refresh().catch((error) => {
      if (current === selection.signal && error?.name !== 'AbortError') report(error);
    });
  }
  selection.subscribe(selected, ctx.fiber.signal);
  selected();
  ctx.effect(() =>
    ctx.miniProjections.register('conversation-permissions', {
      async sync(_revision, reconnect, id) {
        if (reconnect || !id || selection.activeConversation === id) await refresh();
      },
    }),
  );
  ctx.on('conversation/initialize', async (workspace, id) => {
    const mode = draftModes.get(workspace);
    if (mode && mode !== 'standard')
      await browserRequest(ctx, path(id), payload('PATCH', { permission: mode }));
    draftModes.delete(workspace);
  });
  ctx.provide('miniPermissions', {
    get: permission,
    set: setPermission,
    subscribe(listener, signal) {
      changes.addEventListener('change', listener, { signal });
    },
  });
}

export default {
  inject: ['miniSelection', 'miniProjections'],
  provide: ['miniPermissions'],
  apply: setup,
};
