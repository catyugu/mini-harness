import type { Context, Plugin } from 'mini-harness/cordis';
import { HttpError, HttpReply, type RouteHandler } from '@mini-harness/transport/routes';
import type { Branches, ConversationExecutionPort } from './api.ts';
import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import { isUserRecord, transcriptMessage } from './transcript.ts';

function branches(log: SessionLogReader): Branches {
  return {
    leafId: log.leafId,
    branches: [...new Set([...log.heads(), log.leafId])].map((leafId) => {
      let summary = '';
      for (let id = leafId; id !== null; ) {
        const entry = log.entry(id)!;
        const message = transcriptMessage(entry);
        if (isUserRecord(message)) {
          const { userText, attachments } = message.presentation;
          summary = (userText.trim().replace(/\s+/g, ' ') || attachments[0]?.name || '').slice(0, 120);
          break;
        }
        id = entry.parentId;
      }
      return { leafId, summary, timestamp: leafId === null ? null : log.entry(leafId)!.timestamp };
    }),
  };
}

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessConversationExecution', 'harnessSessions'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const { harnessRoutes: routes, harnessChanges: changes, harnessSessions: sessions } = ctx;
  const execution: ConversationExecutionPort = ctx.harnessConversationExecution;
  ctx.effect(() => changes.register('queue'));
  ctx.on('conversation/inbox-changed', (id) => changes.invalidate('queue', id));

  const add = (method: string, path: string, handler: RouteHandler) =>
    ctx.effect(() => routes.register(method, path, handler));
  add('GET', '/api/sessions/:id/branches', ({ params: { id } }) => {
    sessions.assertAvailable(id);
    return sessions.inspectLog(id, branches);
  });
  add('POST', '/api/sessions/:id/branches/select', async ({ params: { id }, body }) => {
    const input = await body();
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new HttpError('invalid_input', 'Invalid branch selection');
    execution.selectBranch(id, input);
    return sessions.inspectLog(id, branches);
  });
  add('POST', '/api/sessions/:id/fork', async ({ params: { id }, body }) => {
    const input = await body();
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.hasOwn(input, 'ownerId'))
      throw new HttpError('invalid_input', 'Invalid fork request');
    const { sourceEntryId, title } = input;
    return new HttpReply(201, await execution.fork(id, { sourceEntryId, title, ownerId: null }));
  });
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
    const { message, model, attachments, thinkingLevel, mode, messageId, target } = input;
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
