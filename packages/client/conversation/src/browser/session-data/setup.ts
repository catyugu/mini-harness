import { api } from '@mini-harness/ui-runtime/http';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { sessionEndpoints } from '@mini-harness/sessions/endpoints';
import { conversationEndpoints } from '@mini-harness/conversation/endpoints';
import type { Context } from 'mini-harness/cordis';
import type { SessionSummary } from '@mini-harness/conversation/session-data';
import type { ClientSessions } from './api.ts';
import { createSession } from './model.ts';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';

export async function setupSessionData(ctx: Context) {
  const byRecent = (a: SessionSummary, b: SessionSummary) => b.updatedAt.localeCompare(a.updatedAt);
  const sessions = new RemoteStore(
    async () => (await remoteCall(ctx, conversationEndpoints.summaries, {})).sort(byRecent),
    {
      fetch: (ids) => remoteCall(ctx, conversationEndpoints.summaries, { id: [...ids] }),
      merge: (current, updated, ids) =>
        [...current.filter(({ id }) => !ids.has(id)), ...updated].sort(byRecent),
    },
  );
  await sessions.refresh();
  ctx.miniProjections.register('sessions', sessions);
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
  sessions.subscribe(() => {
    for (const [id, { model }] of models) {
      const summary = sessions.getSnapshot().find((item) => item.id === id);
      if (!summary) release(id);
      else if (summary.run?.id !== model.session.getSnapshot().run?.id)
        void model.session.refresh().catch(report);
    }
  }, ctx.fiber.signal);
  ctx.miniProjections.register('conversation-records', {
    async sync(_revision, reconnect, changedId) {
      await Promise.all(
        [...models]
          .filter(([id]) => reconnect || !changedId || changedId === id)
          .map(([, { model }]) => model.syncRecords()),
      );
    },
  });
  ctx.miniProjections.register('queue', {
    async sync(_revision, reconnect, changedId) {
      await Promise.all(
        [...models]
          .filter(([id]) => reconnect || !changedId || changedId === id)
          .map(([, { model }]) => model.refreshQueue()),
      );
    },
  });
  const service: ClientSessions = {
    getSnapshot: sessions.getSnapshot,
    acquire(id, consumer) {
      consumer.throwIfAborted();
      ctx.fiber.signal.throwIfAborted();
      if (!service.find(id)) throw new Error('Conversation not found');
      let entry = models.get(id);
      if (!entry) {
        const controller = new AbortController();
        const signal = AbortSignal.any([ctx.fiber.signal, controller.signal]);
        entry = { controller, model: createSession(ctx, id, signal), consumers: new Map() };
        models.set(id, entry);
        void entry.model.session.refresh().catch(report);
      }
      const { consumers } = entry;
      if (!consumers.has(consumer)) {
        const dispose = () => {
          consumers.delete(consumer);
          if (!consumers.size) release(id);
        };
        consumers.set(consumer, dispose);
        consumer.addEventListener('abort', dispose, { once: true });
      }
      return entry.model.session;
    },
    find: (id) => sessions.getSnapshot().find((item) => item.id === id),
    refresh: (id) => sessions.refreshIds([id]),
    async readAttachment(sessionId, attachmentId, signal) {
      const { data } = await remoteCall(
        ctx,
        sessionEndpoints.attachment,
        { id: sessionId, attachment: attachmentId },
        signal,
      );
      return data;
    },
    subscribe: (listener) => sessions.subscribe(listener, ctx.fiber.signal),
    async create(workspace, options) {
      const record = await remoteCall(ctx, sessionEndpoints.workspaceCreate, {
        id: workspace,
        ...(options === undefined ? {} : { options }),
      });
      await sessions.refreshIds([record.id]);
      return record;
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
}
