import type { Context } from 'mini-harness/cordis';
import { HttpError, HttpReply } from '@mini-harness/transport/routes';

export function registerRoutes(ctx: Context) {
  const add = (method: string, path: string, handler: Parameters<typeof ctx.harnessRoutes.register>[2]) =>
    ctx.effect(() => ctx.harnessRoutes.register(method, path, handler));
  add('GET', '/api/sessions/:id/queue', ({ params }) => ctx.harnessConversationExecution.queue(params.id));
  add('POST', '/api/sessions/:id/revise', async ({ params, body }) => {
    const input = await body(20 * 1024 * 1024);
    if (
      !input ||
      typeof input.sourceEntryId !== 'string' ||
      !Object.hasOwn(input, 'expectedLeafId') ||
      typeof input.message !== 'string'
    )
      throw new HttpError('invalid_input', 'Invalid revision request');
    return ctx.harnessConversationExecution.reviseAndStart(params.id, input);
  });
  add('DELETE', '/api/sessions/:id/queue', ({ params, signal }) => {
    return ctx.harnessConversationExecution.cancelQueue(params.id, undefined, signal);
  });
  add('DELETE', '/api/sessions/:id/queue/:item', ({ params, signal }) => {
    return ctx.harnessConversationExecution.cancelQueue(params.id, params.item, signal);
  });
  add('POST', '/api/sessions/:id/runs/:run/cancel', ({ params }) => {
    const cancelled = ctx.harnessConversationExecution.stop(params.id, params.run);
    if (!cancelled) ctx.harnessSessions.assertAvailable(params.id);
    return { cancelled };
  });
  add(
    'GET',
    '/api/sessions/:id/runs/:run/input',
    ({ params }) => ctx.harnessConversationExecution.retryInput(params.id, params.run) ?? null,
  );
  add('GET', '/api/sessions/:id/runs', ({ params }) => ({
    run: ctx.harnessConversationExecution.info(params.id) ?? null,
  }));
  add('POST', '/api/sessions/:id/runs', async ({ params, body }) => {
    const input = await body(20 * 1024 * 1024);
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new HttpError('invalid_input', 'Invalid run request');
    const { message, model, attachments, thinkingLevel, mode, messageId } = input;
    return new HttpReply(202, {
      messageId: ctx.harnessConversationExecution.send(params.id, {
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
