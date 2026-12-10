import { scopeTarget } from '@mini-harness/plugin-api/scopes';
import type { Context } from 'mini-harness/cordis';
import { searchSessions } from './search.ts';
import type { SessionSummary } from '../shared/api.ts';
import { conversationEndpoints as endpoints } from '../shared/endpoints.ts';
import { isRunning } from '@mini-harness/conversation-execution/stream';

export function setupSessionData(ctx: Context) {
  const { harnessSessions: sessions, harnessConversationExecution: execution, harnessChanges: changes } = ctx;
  changes.register('sessions');
  ctx.on('conversation/waiting-for-user-changed', (id) => changes.invalidate('sessions', id));
  ctx.harnessRoutes.register(endpoints.search, ({ q }, { signal }) =>
    searchSessions(sessions, q.trim(), signal),
  );
  ctx.on('session/changed', ({ id }) => changes.invalidate('sessions', id));
  ctx.on('conversation/execution-changed', (id) => changes.invalidate('sessions', id));
  ctx.harnessRoutes.register(endpoints.summaries, ({ id: ids = [] }): SessionSummary[] => {
    const records = ids.length ? [...new Set(ids)].flatMap((id) => sessions.get(id) ?? []) : sessions.list();
    return records.map((record) => {
      const info = execution.info(record.id);
      const modified = sessions.modifiedAt(record);
      const run = info && {
        id: info.id,
        state: info.state,
        createdAt: info.createdAt,
        ...(info.finishedAt === undefined ? {} : { finishedAt: info.finishedAt }),
        ...(info.error === undefined ? {} : { error: info.error }),
      };
      const lastRun = run?.finishedAt ?? run?.createdAt;
      const scope = scopeTarget(ctx, sessions.runScope(record.id));
      const logError = sessions.logError(record.id);
      return {
        ...record,
        updatedAt: lastRun && lastRun > modified ? lastRun : modified,
        waitingForUser: scope.bail(scope, 'conversation/waiting-for-user', record.id) === true,
        ...(logError === undefined ? {} : { logError }),
        ...(run === undefined ? {} : { run }),
      };
    });
  });
}

export function setup(ctx: Context) {
  const { harnessSessions: sessions, harnessConversationExecution: execution, harnessChanges: changes } = ctx;
  changes.register('conversation-records');
  ctx.on('session/changed', ({ id, commit }) => {
    if (commit && commit.leafId !== commit.previousLeafId) changes.invalidate('conversation-records', id);
  });

  ctx.harnessRoutes.register(endpoints.snapshot, ({ id }) => ({
    ...execution.snapshot(id),
    queue: execution.queue(id),
  }));
  ctx.harnessRoutes.register(endpoints.history, ({ id, leafId }) => execution.history(id, leafId || null));
  ctx.harnessRoutes.register(endpoints.events, ({ id, run, after = 0 }, { stream, response }) => {
    sessions.assertAvailable(id);
    const detach = execution.watch(
      id,
      run,
      after,
      (event) => {
        stream.send(event);
        if ((event.type === 'run' || event.type === 'snapshot') && !isRunning(event.run)) stream.end();
      },
      stream.end,
    );
    response.once('close', detach);
    stream.start();
    return stream.closed;
  });
}
