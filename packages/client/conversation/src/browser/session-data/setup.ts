import { api } from '@mini-harness/ui-runtime/http';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { sessionEndpoints } from '@mini-harness/sessions/endpoints';
import { conversationEndpoints } from '@mini-harness/conversation/endpoints';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { SessionSummary } from '@mini-harness/conversation/stream';
import type { ClientSessions } from './api.ts';
import { createSession } from './model.ts';
import { selectedSession } from './current.ts';
import { createReceipts, terminalResult } from './receipts.ts';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';

export async function setupSessionData(ctx: Context) {
  const byRecent = (a: SessionSummary, b: SessionSummary) => b.updatedAt.localeCompare(a.updatedAt);
  const sessions = new RemoteStore(
    ctx.fiber.signal,
    async () => (await remoteCall(ctx, conversationEndpoints.summaries, {})).sort(byRecent),
    {
      fetch: (ids) => remoteCall(ctx, conversationEndpoints.summaries, { id: [...ids] }),
      merge: (current, updated, ids) =>
        [...current.filter(({ id }) => !ids.has(id)), ...updated].sort(byRecent),
    },
  );
  await sessions.refresh();
  ctx.miniProjections.register('sessions', sessions);
  const commands = new Map<string, { key: string; messageId: string }>();
  const models = new Map<
    string,
    {
      controller: AbortController;
      model: ReturnType<typeof createSession>;
      consumers: Map<AbortSignal, () => void>;
    }
  >();
  function release(id: string) {
    const entry = models.get(id);
    if (!entry) return;
    models.delete(id);
    entry.controller.abort();
    for (const [signal, dispose] of entry.consumers) signal.removeEventListener('abort', dispose);
  }
  ctx.effect(() => () => {
    for (const id of models.keys()) release(id);
  });
  function report(error: unknown) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) ctx.logger.error(error);
  }
  function getModel(id: string) {
    ctx.fiber.signal.throwIfAborted();
    if (!service.find(id)) throw new Error('Conversation not found');
    let entry = models.get(id);
    if (!entry) {
      const controller = new AbortController();
      const signal = AbortSignal.any([ctx.fiber.signal, controller.signal]);
      entry = { controller, model: createSession(ctx, id, signal, commands), consumers: new Map() };
      models.set(id, entry);
    }
    return entry;
  }
  function pruneCommands() {
    for (const key of commands.keys()) {
      const id = key.slice(key.indexOf(':') + 1);
      const exists = key.startsWith('session:') ? service.find(id) : ctx.miniWorkspaces.find(id);
      if (!exists) commands.delete(key);
    }
  }
  sessions.subscribe(() => {
    for (const id of models.keys()) if (!service.find(id)) release(id);
    pruneCommands();
  }, ctx.fiber.signal);
  ctx.effect(() => ctx.miniWorkspaces.subscribe(pruneCommands));
  const attachments = createResourceProvider(
    {
      key: ({ sessionId, attachmentId }: { sessionId: string; attachmentId: string }) =>
        JSON.stringify([sessionId, attachmentId]),
      load: async ({ sessionId, attachmentId }, signal) => {
        const { data } = await remoteCall(
          ctx,
          sessionEndpoints.attachment,
          { id: sessionId, attachment: attachmentId },
          signal,
        );
        return data;
      },
    },
    ctx.fiber,
    report,
  );

  const selection = selectedSession(ctx);
  const receipts = createReceipts(ctx);
  const absent = { getSnapshot: () => undefined, subscribe: () => () => {} };
  const service: ClientSessions = {
    receipts,
    markViewed(id, result) {
      if (terminalResult(models.get(id)?.model.getSnapshot().data?.run) === result) receipts.mark(id, result);
    },
    current: selection.current,
    getSnapshot: sessions.getSnapshot,
    acquire(id, consumer) {
      consumer.throwIfAborted();
      const entry = getModel(id);
      const { consumers } = entry;
      if (!consumers.has(consumer)) {
        const dispose = () => {
          consumers.delete(consumer);
          if (!consumers.size) release(id);
        };
        consumers.set(consumer, dispose);
        consumer.addEventListener('abort', dispose, { once: true });
      }
      return entry.model;
    },
    source(id) {
      if (id === undefined) return absent;
      return {
        getSnapshot: () => models.get(id)?.model.getSnapshot(),
        subscribe(listener) {
          const lifetime = new AbortController();
          const model = service.acquire(id, lifetime.signal);
          const unsubscribe = model.subscribe(listener);
          return () => {
            unsubscribe();
            lifetime.abort();
          };
        },
      };
    },
    find: (id) => sessions.getSnapshot().find((item) => item.id === id),
    refresh: (id) => sessions.refreshIds([id]),
    async submit(id, input, revision) {
      return getModel(id).model.submit(input, revision);
    },
    attachmentSource: attachments.source,
    attachment: (sessionId, attachmentId, signal) => attachments.acquire({ sessionId, attachmentId }, signal),
    subscribe: (listener) => sessions.subscribe(listener, ctx.fiber.signal),
    async create(workspaceId, input) {
      const options: Record<string, unknown> = Object.create(null);
      ctx.emit('conversation/draft-options', workspaceId, options);
      const key = JSON.stringify([options, input]);
      const commandKey = 'workspace:' + workspaceId;
      let request = commands.get(commandKey);
      if (request?.key !== key) {
        request = { key, messageId: input.messageId ?? crypto.randomUUID() };
        commands.set(commandKey, request);
      }
      const { session } = await remoteCall(ctx, conversationEndpoints.create, {
        workspaceId,
        options,
        ...input,
        messageId: request.messageId,
      });
      if (commands.get(commandKey) === request) commands.delete(commandKey);
      sessions.accept([session], [session.id]);
      void ctx.parallel('conversation/created', workspaceId, options).catch(report);
      return session;
    },
    async rename(id, title) {
      await remoteCall(ctx, sessionEndpoints.rename, { id, title });
      await sessions.refreshIds([id]);
    },
    async remove(ids) {
      const { deleted } = await remoteCall(ctx, sessionEndpoints.delete, { ids });
      await sessions.refreshIds(deleted);
    },
    search(query, signal) {
      return remoteCall(ctx, conversationEndpoints.search, { q: query }, signal);
    },
    async export(ids, signal) {
      return (
        await api('/sessions/export', { method: 'POST', body: JSON.stringify({ ids }), signal })
      ).blob();
    },
  };
  ctx.provide('miniSessions', service);
  return selection.start;
}
