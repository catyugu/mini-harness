import { registerPermissionsView } from './permissions-view.tsx';
import type { Context } from 'mini-harness/cordis';
import type { ConversationPermission, EffectivePermission } from '@mini-harness/tool-policy/permissions';
import { permissionEndpoints } from '@mini-harness/tool-policy/endpoints';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { ViewScope } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';

export interface PermissionsModel extends Observable<EffectivePermission | undefined> {
  set(mode: ConversationPermission): Promise<void>;
}
export interface PermissionsData {
  forScope(
    scope: ViewScope,
    signal: AbortSignal,
    workspace?: Observable<string | undefined>,
  ): PermissionsModel;
}
declare module 'mini-harness/cordis' {
  interface Context {
    miniPermissions: PermissionsData;
  }
}

function setup(ctx: Context) {
  ctx.locale.register('permissions', { en, zh });
  const activation = ctx.fiber.signal;
  const drafts = new Map<string, ConversationPermission>();
  const notifications = createNotifier(activation, (error) => ctx.logger.error(error));
  const provider = createResourceProvider(
    {
      key: (id: string) => id,
      load: (id, signal) => remoteCall(ctx, permissionEndpoints.read, { id }, signal),
    },
    ctx.fiber,
    (error) => ctx.logger.error(error),
  );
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
    if (options.permissions === drafts.get(workspace) && drafts.delete(workspace)) notifications.notify();
  });
  ctx.provide('miniPermissions', {
    forScope(scope, consumer, workspace) {
      const signal = AbortSignal.any([activation, consumer]);
      signal.throwIfAborted();
      if (scope.kind === 'session') {
        const id = scope.sessionId;
        const resource = provider.acquire(id, signal);
        return {
          getSnapshot: () => resource.getSnapshot().data,
          subscribe: resource.subscribe,
          async set(mode) {
            signal.throwIfAborted();
            if (resource.getSnapshot().data === undefined)
              throw new Error(ctx.locale.bind('permissions')('modeUnavailable'));
            await remoteCall(ctx, permissionEndpoints.write, { id, mode });
            await provider.invalidate((key) => key === id);
          },
        };
      }
      const changes = createNotifier(signal, (error) => ctx.logger.error(error));
      notifications.subscribe(changes.notify, signal);
      const unwatch = workspace?.subscribe(changes.notify);
      if (unwatch) signal.addEventListener('abort', unwatch, { once: true });
      return {
        getSnapshot() {
          const id = workspace?.getSnapshot();
          if (id) return drafts.get(id) ?? 'normal';
        },
        subscribe: changes.subscribe,
        async set(mode) {
          signal.throwIfAborted();
          const id = workspace?.getSnapshot();
          if (!id) throw new Error(ctx.locale.bind('permissions')('modeUnavailable'));
          drafts.set(id, mode);
          notifications.notify();
        },
      };
    },
  });
  ctx.inject(['miniSlots'], registerPermissionsView);
}
export default {
  inject: ['miniProjections', 'locale'],
  provide: ['miniPermissions'],
  apply: setup,
};
