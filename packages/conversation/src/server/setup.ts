import { scopeTarget } from '@mini-harness/plugin-api/scopes';
import type { SessionChange } from '@mini-harness/sessions/records';
import type { Context } from 'mini-harness/cordis';
import { searchSessions } from './search.ts';
import type { RunSnapshot, SessionSummary } from '../shared/api.ts';
import { eventStream } from '@mini-harness/transport/http';
import { HttpError } from '@mini-harness/transport/routes';
import { isRunning } from '@mini-harness/conversation-execution/stream';
import { projectHistory, projectRecord } from './display-events.ts';

export function setupSessionData(ctx: Context) {
  const { harnessSessions: sessions, harnessConversationExecution: execution, harnessChanges: changes } = ctx;
  ctx.effect(() => changes.register('sessions'));
  ctx.effect(() =>
    ctx.harnessRoutes.register('GET', '/api/sessions/search', ({ url, signal }) => {
      const query = (url.searchParams.get('q') ?? '').trim();
      if (query.length > 120) throw new HttpError('invalid_input', 'Search query is too long');
      return searchSessions(sessions, query, signal);
    }),
  );
  ctx.effect(() => {
    const invalidate = (event: Event) => {
      if (event instanceof CustomEvent) changes.invalidate('sessions', event.detail.id);
    };
    const sources = [sessions.events, execution.events];
    for (const source of sources) source.addEventListener('change', invalidate);
    return () => sources.forEach((source) => source.removeEventListener('change', invalidate));
  });
  ctx.effect(() =>
    ctx.harnessRoutes.register('GET', '/api/session-summaries', ({ url }): SessionSummary[] => {
      const ids = url.searchParams.getAll('id');
      if (ids.length > 100) throw new HttpError('invalid_input', 'Invalid conversation selection');
      const records = ids.length
        ? [...new Set(ids)].flatMap((id) => sessions.get(id) ?? [])
        : sessions.list();
      return records.map((record) => {
        const info = execution.info(record.id);
        const modified = sessions.modifiedAt(record);
        const run = info && {
          id: info.id,
          state: info.state,
          createdAt: info.createdAt,
          finishedAt: info.finishedAt,
          error: info.error,
        };
        const lastRun = run?.finishedAt ?? run?.createdAt;
        return {
          ...record,
          updatedAt: lastRun && lastRun > modified ? lastRun : modified,
          waitingForUser: ctx.events
            .listeners('conversation/waiting-for-user', scopeTarget(ctx, sessions.runScope(record.id)))
            .some(({ callback }) => callback(record.id) === true),
          logError: sessions.logError(record.id),
          run,
        };
      });
    }),
  );
}

export function setup(ctx: Context) {
  const { harnessSessions: sessions, harnessConversationExecution: execution, harnessChanges: changes } = ctx;
  const add = (path: string, handler: Parameters<typeof ctx.harnessRoutes.register>[2]) =>
    ctx.effect(() => ctx.harnessRoutes.register('GET', path, handler));
  ctx.effect(() => changes.register('conversation-records'));
  ctx.effect(() => {
    const invalidate = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const { id, commit } = (event as CustomEvent<SessionChange>).detail;
      if (commit && commit.leafId !== commit.previousLeafId) changes.invalidate('conversation-records', id);
    };
    sessions.events.addEventListener('change', invalidate);
    return () => sessions.events.removeEventListener('change', invalidate);
  });

  add('/api/sessions/:id/history', ({ params: { id } }): RunSnapshot => {
    const snapshot = execution.snapshot(id);
    return {
      ...snapshot,
      timeline: projectHistory(ctx, id, snapshot.timeline),
      queue: execution.queue(id),
      records: snapshot.records.map((record) => projectRecord(ctx, id, record)),
    };
  });

  add('/api/sessions/:id/events', ({ params: { id }, url, response }) => {
    sessions.assertAvailable(id);
    const runId = url.searchParams.get('run');
    if (!runId) throw new HttpError('invalid_input', 'Run ID is required');
    const stream = eventStream(response);
    const detach = execution.watch(
      id,
      runId,
      Number(url.searchParams.get('after') ?? 0),
      (event) => {
        if (event.type === 'snapshot')
          stream.send({
            ...event,
            timeline: projectHistory(ctx, id, event.timeline),
            records: event.records.map((record) => projectRecord(ctx, id, record)),
          });
        else if (event.type === 'branch')
          stream.send({ ...event, entries: projectHistory(ctx, id, event.entries) });
        else if (event.type === 'record-update' && event.operation === 'set')
          stream.send({ ...event, record: projectRecord(ctx, id, event.record) });
        else stream.send(event);
        if ((event.type === 'run' || event.type === 'snapshot') && !isRunning(event.run)) response.end();
      },
      () => response.end(),
    );
    response.once('close', detach);
    stream.start();
  });
}
