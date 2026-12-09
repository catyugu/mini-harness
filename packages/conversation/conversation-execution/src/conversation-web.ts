import type { Context, Plugin } from 'mini-harness/cordis';
import { HttpError, HttpReply, jsonObject } from '@mini-harness/transport/routes';
import { isThinkingLevel } from '@mini-harness/llm/vocabulary';
import type { Attachment } from '@mini-harness/input/message';
import { messageModes, type ConversationExecutionPort, type RunSubmission } from './api.ts';

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessConversationExecution', 'harnessSessions'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function historyPointer(value: unknown): string | null {
  if (value === null || typeof value === 'string') return value;
  throw new HttpError('invalid_input', 'Invalid history position');
}

function messageInput(input: Record<string, unknown>) {
  const { message, attachments, model, thinkingLevel } = input;
  if (typeof message !== 'string') throw new HttpError('invalid_input', 'Invalid message');
  if (thinkingLevel !== undefined && thinkingLevel !== null && !isThinkingLevel(thinkingLevel))
    throw new HttpError('invalid_input', 'Invalid thinking level');

  let selection: RunSubmission['model'];
  if (model !== undefined) {
    const { provider, id } = jsonObject(model);
    if (typeof provider !== 'string' || (id !== undefined && typeof id !== 'string'))
      throw new HttpError('invalid_input', 'Invalid model choice');
    selection = { provider, ...(id === undefined ? {} : { id }) };
  }
  let files: Attachment[] | undefined;
  if (attachments !== undefined) {
    if (!Array.isArray(attachments)) throw new HttpError('invalid_input', 'Invalid attachments');
    files = attachments.map((raw: unknown) => {
      const { name, mimeType, data } = jsonObject(raw);
      if (typeof name !== 'string' || typeof mimeType !== 'string' || typeof data !== 'string')
        throw new HttpError('invalid_input', 'Invalid attachment');
      return { name, mimeType, data };
    });
  }
  return {
    message,
    ...(files === undefined ? {} : { attachments: files }),
    ...(selection === undefined ? {} : { model: selection }),
    ...(thinkingLevel === undefined ? {} : { thinkingLevel }),
  };
}

function runSubmission(input: Record<string, unknown>): RunSubmission {
  const { mode, messageId, target } = input;
  const selectedMode = messageModes.find((candidate) => candidate === mode);
  if (mode !== undefined && selectedMode === undefined)
    throw new HttpError('invalid_input', 'Invalid message mode');
  if (messageId !== undefined && typeof messageId !== 'string')
    throw new HttpError('invalid_input', 'Invalid message ID');
  const position = jsonObject(target);
  if (Object.hasOwn(position, 'leafId') === Object.hasOwn(position, 'runId'))
    throw new HttpError('invalid_input', 'Invalid input target');
  let destination: NonNullable<RunSubmission['target']>;
  if (Object.hasOwn(position, 'leafId')) destination = { leafId: historyPointer(position.leafId) };
  else {
    if (typeof position.runId !== 'string') throw new HttpError('invalid_input', 'Invalid Run target');
    destination = { runId: position.runId };
  }
  return {
    ...messageInput(input),
    ...(selectedMode === undefined ? {} : { mode: selectedMode }),
    ...(messageId === undefined ? {} : { messageId }),
    target: destination,
    origin: { source: 'user' },
  };
}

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
    const { leafId, expectedLeafId } = jsonObject(await body());
    execution.selectBranch(id, {
      leafId: historyPointer(leafId),
      expectedLeafId: historyPointer(expectedLeafId),
    });
    return sessions.inspectLog(id, (log) => ({ leafId: log.leafId, heads: log.heads() }));
  });
  routes.register('POST', '/api/sessions/:id/fork', async ({ params: { id }, body }) => {
    const input = jsonObject(await body());
    if (Object.hasOwn(input, 'ownerId')) throw new HttpError('invalid_input', 'Invalid fork request');
    const { sourceEntryId, title } = input;
    if (title !== undefined && typeof title !== 'string')
      throw new HttpError('invalid_input', 'Invalid title');
    return new HttpReply(
      201,
      await sessions.fork(
        { sessionId: id, entryId: historyPointer(sourceEntryId) },
        title === undefined ? {} : { title },
      ),
    );
  });
  routes.register('GET', '/api/sessions/:id/queue', ({ params }) => execution.queue(params.id));
  routes.register('POST', '/api/sessions/:id/revise', async ({ params, body }) => {
    const input = jsonObject(await body(20 * 1024 * 1024));
    if (typeof input.sourceEntryId !== 'string')
      throw new HttpError('invalid_input', 'Invalid revision request');
    return execution.reviseAndStart(params.id, {
      ...messageInput(input),
      sourceEntryId: input.sourceEntryId,
      expectedLeafId: historyPointer(input.expectedLeafId),
    });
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
    const input = jsonObject(await body());
    execution.retry(params.id, params.run, historyPointer(input.expectedLeafId));
    return { ok: true };
  });
  routes.register('GET', '/api/sessions/:id/runs', ({ params }) => ({
    run: execution.info(params.id) ?? null,
  }));
  routes.register('POST', '/api/sessions/:id/runs', async ({ params, body }) => {
    const input = runSubmission(jsonObject(await body(20 * 1024 * 1024)));
    return new HttpReply(202, { messageId: execution.send(params.id, input) });
  });
}
