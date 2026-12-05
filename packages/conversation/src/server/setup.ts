import { transcriptNamespace } from '@mini-harness/runs/transcript';
import type { Context } from 'mini-harness/cordis';
import { searchSessions } from './search.ts';
import type { RunSnapshot, SessionSummary } from '../shared/api.ts';
import { eventStream } from '@mini-harness/transport/http';
import { HttpError } from '@mini-harness/transport/routes';
import { isRunning } from '@mini-harness/runs/run-state';
import { projectHistory, projectToolEvent, projectToolResult } from './display-events.ts';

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
          waitingForUser: sessions.waitingForUser(record.id),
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
      if (
        event instanceof CustomEvent &&
        event.detail.record &&
        (event.detail.namespace !== transcriptNamespace || event.detail.record.records.length)
      )
        changes.invalidate('conversation-records', event.detail.id);
    };
    sessions.events.addEventListener('change', invalidate);
    return () => sessions.events.removeEventListener('change', invalidate);
  });

  add('/api/sessions/:id/history', ({ params: { id } }): RunSnapshot => {
    sessions.assertAvailable(id);
    const history = execution.history(id);
    const { partial, tools, records } = execution.activity(id);
    return {
      ...history,
      leafId: history?.leafId ?? null,
      timeline: projectHistory(ctx, id, history?.timeline ?? []),
      run: execution.info(id),
      queue: execution.queue(id, false),
      partial: partial ?? '',
      records,
      tools: tools.map((tool) => projectToolEvent(ctx, id, tool)),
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
            tools: event.tools.map((tool) => projectToolEvent(ctx, id, tool)),
          });
        else if (event.type === 'tool-end')
          stream.send({ ...event, message: projectToolResult(ctx, id, event.message) });
        else stream.send(event.type === 'tool' ? projectToolEvent(ctx, id, event) : event);
        if ((event.type === 'run' || event.type === 'snapshot') && !isRunning(event.run)) response.end();
      },
      () => response.end(),
    );
    response.once('close', detach);
    stream.start();
  });
}
