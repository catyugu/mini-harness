import type { Context, Plugin } from 'mini-harness/cordis';
import { HttpError, HttpReply, type RouteHandler } from '@mini-harness/transport/routes';
import type { ConversationExecutionPort } from './api.ts';
import base, { metadata } from './conversation-manifest.ts';

export { metadata };

export default {
  ...base,
  apply(ctx, config) {
    base.apply(ctx, config);
    ctx.inject(
      ['harnessRoutes', 'harnessChanges', 'harnessConversationExecution', 'harnessSessions'],
      setupRoutes,
    );
  },
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const { harnessRoutes: routes, harnessChanges: changes, harnessSessions: sessions } = ctx;
  const execution: ConversationExecutionPort = ctx.harnessConversationExecution;
  ctx.effect(() => changes.register('queue'));
  ctx.on('conversation/inbox-changed', (id) => changes.invalidate('queue', id));

  const add = (method: string, path: string, handler: RouteHandler) =>
    ctx.effect(() => routes.register(method, path, handler));
  add('GET', '/api/sessions/:id/queue', ({ params }) => execution.queue(params.id));
  add('POST', '/api/sessions/:id/revise', async ({ params, body }) => {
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
  add('DELETE', '/api/sessions/:id/queue', ({ params, signal }) => {
    return execution.cancelQueue(params.id, undefined, signal);
  });
  add('DELETE', '/api/sessions/:id/queue/:item', ({ params, signal }) => {
    return execution.cancelQueue(params.id, params.item, signal);
  });
  add('POST', '/api/sessions/:id/runs/:run/cancel', ({ params }) => {
    const cancelled = execution.stop(params.id, params.run);
    if (!cancelled) sessions.assertAvailable(params.id);
    return { cancelled };
  });
  add(
    'GET',
    '/api/sessions/:id/runs/:run/input',
    ({ params }) => execution.retryInput(params.id, params.run) ?? null,
  );
  add('GET', '/api/sessions/:id/runs', ({ params }) => ({
    run: execution.info(params.id) ?? null,
  }));
  add('POST', '/api/sessions/:id/runs', async ({ params, body }) => {
    const input = await body(20 * 1024 * 1024);
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new HttpError('invalid_input', 'Invalid run request');
    const { message, model, attachments, thinkingLevel, mode, messageId } = input;
    return new HttpReply(202, {
      messageId: execution.send(params.id, {
        message,
        model,
        attachments,
        thinkingLevel,
        mode,
        messageId,
        origin: { source: 'user' },
      }),
    });
  });
}
