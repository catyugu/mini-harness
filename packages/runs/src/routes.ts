import type { Context } from 'mini-harness/cordis';
import { searchSessions } from './search.ts';
import { HttpError, HttpReply } from '@mini-harness/transport/routes';

export function registerRoutes(ctx: Context) {
  const add = (method: string, path: string, handler: Parameters<typeof ctx.harnessRoutes.register>[2]) =>
    ctx.effect(() => ctx.harnessRoutes.register(method, path, handler));
  const session = (id: string) => {
    if (!ctx.harnessSessions.get(id)) throw new HttpError('not_found', 'Conversation not found');
    return id;
  };
  add('GET', '/api/sessions/search', ({ url, signal }) => {
    const query = (url.searchParams.get('q') ?? '').trim();
    if (query.length > 120) throw new HttpError('invalid_input', 'Search query is too long');
    return searchSessions(ctx.harnessSessions, query, signal);
  });
  add('GET', '/api/sessions/:id/queue', ({ params }) => {
    return ctx.harnessRuns.queue(session(params.id));
  });
  add('POST', '/api/sessions/:id/revise', async ({ params, body }) => {
    const id = session(params.id);
    const input = await body(20 * 1024 * 1024);
    if (
      !input ||
      typeof input.sourceEntryId !== 'string' ||
      !Object.hasOwn(input, 'expectedLeafId') ||
      typeof input.message !== 'string'
    )
      throw new HttpError('invalid_input', 'Invalid revision request');
    return ctx.harnessRuns.reviseAndStart(id, input);
  });
  add('DELETE', '/api/sessions/:id/queue', async ({ params, signal }) => {
    return ctx.harnessRuns.cancelQueue(session(params.id), undefined, signal);
  });
  add('DELETE', '/api/sessions/:id/queue/:item', async ({ params, signal }) => {
    return ctx.harnessRuns.cancelQueue(session(params.id), params.item, signal);
  });
  add('POST', '/api/sessions/:id/cancel', ({ params }) => ({
    cancelled: ctx.harnessRuns.stop(session(params.id)),
  }));
  add(
    'GET',
    '/api/sessions/:id/runs/:run/input',
    ({ params }) => ctx.harnessRuns.retryInput(session(params.id), params.run) ?? null,
  );
  add('GET', '/api/sessions/:id/runs', ({ params }) => ({
    run: ctx.harnessRuns.info(session(params.id)) ?? null,
  }));
  add('POST', '/api/sessions/:id/runs', async ({ params, body }) => {
    const id = session(params.id);
    const input = await body(20 * 1024 * 1024);
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new HttpError('invalid_input', 'Invalid run request');
    const { message, model, attachments, thinkingLevel, mode } = input;
    return new HttpReply(
      202,
      ctx.harnessRuns.send(id, {
        message,
        model,
        attachments,
        thinkingLevel,
        mode,
        origin: { source: 'user' },
      }),
    );
  });
}
