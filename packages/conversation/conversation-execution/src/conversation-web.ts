import type { Context, Plugin } from 'mini-harness/cordis';
import { HttpError, HttpReply } from '@mini-harness/transport/routes';
import type { ConversationExecutionPort } from './api.ts';

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessConversationExecution', 'harnessSessions'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const { harnessRoutes: routes, harnessChanges: changes, harnessSessions: sessions } = ctx;
  const execution: ConversationExecutionPort = ctx.harnessConversationExecution;
  changes.register('queue');
  ctx.on('conversation/inbox-changed', (id) => changes.invalidate('queue', id));

  routes.register('GET', '/api/sessions/:id/branches', ({ params: { id } }) => {
    sessions.assertAvailable(id);
    return sessions.inspectLog(id, (log) => ({ leafId: log.leafId, heads: log.heads() }));
  });
  routes.register('POST', '/api/sessions/:id/branches/select', async ({ params: { id }, body }) => {
    const input = await body();
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new HttpError('invalid_input', 'Invalid branch selection');
    execution.selectBranch(id, input);
    return sessions.inspectLog(id, (log) => ({ leafId: log.leafId, heads: log.heads() }));
  });
  routes.register('POST', '/api/sessions/:id/fork', async ({ params: { id }, body }) => {
    const input = await body();
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.hasOwn(input, 'ownerId'))
      throw new HttpError('invalid_input', 'Invalid fork request');
    const { sourceEntryId, title } = input;
    if (sourceEntryId !== null && typeof sourceEntryId !== 'string')
      throw new HttpError('invalid_input', 'Invalid history position');
    return new HttpReply(201, await sessions.fork({ sessionId: id, entryId: sourceEntryId }, { title }));
  });
  routes.register('GET', '/api/sessions/:id/queue', ({ params }) => execution.queue(params.id));
  routes.register('POST', '/api/sessions/:id/revise', async ({ params, body }) => {
    const input = await body(20 * 1024 * 1024);
    if (
      !input ||
      typeof input.sourceEntryId !== 'string' ||
      !Object.hasOwn(input, 'expectedLeafId') ||
      typeof input.message !== 'string'
    )
      throw new HttpError('invalid_input', 'Invalid revision request');
    return execution.reviseAndStart(params.id, input);
  });
  routes.register('DELETE', '/api/sessions/:id/queue', ({ params, signal }) => {
    return execution.cancelQueue(params.id, undefined, signal);
  });
  routes.register('DELETE', '/api/sessions/:id/queue/:item', ({ params, signal }) => {
    return execution.cancelQueue(params.id, params.item, signal);
  });
  routes.register('POST', '/api/sessions/:id/runs/:run/cancel', ({ params }) => {
    const cancelled = execution.stop(params.id, params.run);
    if (!cancelled) sessions.assertAvailable(params.id);
    return { cancelled };
  });
  routes.register(
    'GET',
    '/api/sessions/:id/runs/:run/input',
    ({ params }) => execution.retryInput(params.id, params.run) ?? null,
  );
  routes.register('POST', '/api/sessions/:id/runs/:run/retry', async ({ params, body }) => {
    const input = await body();
    if (!input || !Object.hasOwn(input, 'expectedLeafId'))
      throw new HttpError('invalid_input', 'History position is required');
    execution.retry(params.id, params.run, input.expectedLeafId);
    return { ok: true };
  });
  routes.register('GET', '/api/sessions/:id/runs', ({ params }) => ({
    run: execution.info(params.id) ?? null,
  }));
  routes.register('POST', '/api/sessions/:id/runs', async ({ params, body }) => {
    const input = await body(20 * 1024 * 1024);
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new HttpError('invalid_input', 'Invalid run request');
    const { message, model, attachments, thinkingLevel, mode, messageId, target } = input;
    if (target === undefined) throw new HttpError('invalid_input', 'Input target is required');
    return new HttpReply(202, {
      messageId: execution.send(params.id, {
        message,
        model,
        attachments,
        thinkingLevel,
        mode,
        messageId,
        target,
        origin: { source: 'user' },
      }),
    });
  });
}
