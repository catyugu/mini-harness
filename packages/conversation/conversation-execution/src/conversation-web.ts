import type { Context, Plugin } from 'mini-harness/cordis';
import { executionEndpoints as endpoints } from './shared/endpoints.ts';
export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessConversationExecution', 'harnessSessions'],
  apply: setupRoutes,
} satisfies Plugin.Object;
function setupRoutes(ctx: Context) {
  const {
    harnessRoutes: routes,
    harnessChanges: changes,
    harnessSessions: sessions,
    harnessConversationExecution: execution,
  } = ctx;
  changes.register('queue');
  ctx.on('conversation/inbox-changed', (id) => changes.invalidate('queue', id));
  function branches(id: string) {
    sessions.assertAvailable(id);
    return sessions.inspectLog(id, (log) => ({ leafId: log.leafId, heads: log.heads() }));
  }
  routes.register(endpoints.branches, ({ id }) => branches(id));
  routes.register(endpoints.selectBranch, ({ id, ...input }) => {
    execution.selectBranch(id, input);
    return branches(id);
  });
  routes.register(endpoints.fork, ({ id, sourceEntryId, ...input }) =>
    sessions.fork({ sessionId: id, entryId: sourceEntryId }, input),
  );
  routes.register(endpoints.queue, ({ id }) => execution.queue(id));
  routes.register(endpoints.revise, ({ id, ...input }) => execution.reviseAndStart(id, input));
  routes.register(endpoints.discardQueue, ({ id }, { signal }) =>
    execution.cancelQueue(id, undefined, signal),
  );
  routes.register(endpoints.discardInput, ({ id, item }, { signal }) =>
    execution.cancelQueue(id, item, signal),
  );
  routes.register(endpoints.cancel, ({ id, run }) => {
    const cancelled = execution.stop(id, run);
    if (!cancelled) sessions.assertAvailable(id);
    return { cancelled };
  });
  routes.register(endpoints.retryInput, ({ id, run }) => execution.retryInput(id, run) ?? null);
  routes.register(endpoints.retry, ({ id, run, expectedLeafId }) => {
    execution.retry(id, run, expectedLeafId);
    return { ok: true as const };
  });
  routes.register(endpoints.current, ({ id }) => ({ run: execution.info(id) ?? null }));
  routes.register(endpoints.submit, ({ id, ...input }) => ({
    messageId: execution.send(id, { ...input, origin: { source: 'user' } }),
  }));
}
