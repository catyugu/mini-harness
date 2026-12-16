import { DomainError } from '@mini-harness/platform/errors';
import type { Context } from '@mini-harness/cordis';
import type { Attachments } from '@mini-harness/attachments';
import { mountDownloads } from '@mini-harness/attachments/web';

export function sessionFiles(ctx: Context, id: string) {
  const sessions = ctx.harnessSessions;
  const store: Attachments = ctx.harnessAttachments;
  sessions.assertAvailable(id);
  const history = sessions.historyPosition(id);
  if (!history) throw new DomainError('not_found', 'Conversation not found');
  return store.scoped(id, history.resources());
}

export function bindSessionAttachments(ctx: Context) {
  const sessions = ctx.harnessSessions;
  const store = ctx.harnessAttachments;
  store.recover((id) => {
    try {
      return sessions.historyPosition(id)?.resources() ?? new Set<string>();
    } catch (error) {
      // A damaged log cannot prove that its resources are abandoned.
      if (!sessions.logError(id)) throw error;
    }
  });
  ctx.on('session/resource-available', (id, key) => sessionFiles(ctx, id).size(key) !== undefined);
  ctx.effect(() => sessions.registerResources({ release: (ids) => store.release(ids) }));
  ctx.inject(['harnessRoutes'], (scope) =>
    scope.effect(() => sessions.registerResources(mountDownloads(scope, (id) => sessionFiles(ctx, id)))),
  );
}
