import { api, browserRequest, data, payload } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import type { SessionSummary } from '../../shared/api.ts';
import type { SessionRecord, SessionSearchResult } from '@mini-harness/sessions/identity';
import { workspaceRoute } from '@mini-harness/workspaces/browser/route';
import type { SessionsData } from './api.ts';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';

const setup = async (ctx: Context) => {
  const byRecent = (a: SessionSummary, b: SessionSummary) => b.updatedAt.localeCompare(a.updatedAt);
  const sessions = new RemoteStore(
    async () => (await browserRequest<SessionSummary[]>(ctx, '/session-summaries')).sort(byRecent),
    {
      fetch: (ids) =>
        browserRequest<SessionSummary[]>(
          ctx,
          '/session-summaries?' + new URLSearchParams(ids.map((id) => ['id', id])),
        ),
      merge: (current, updated, ids) =>
        [...current.filter(({ id }) => !ids.has(id)), ...updated].sort(byRecent),
    },
  );
  await sessions.refresh();
  ctx.effect(() => ctx.miniProjections.register('sessions', sessions));
  const path = (id: string) => '/sessions/' + encodeURIComponent(id);
  async function write(path: string, method: 'POST' | 'PATCH', body: unknown) {
    const record = await data<SessionRecord>(path, payload(method, body));
    await sessions.refreshIds([record.id]);
    return record;
  }
  const service: SessionsData = {
    get: sessions.get,
    find: (id) => sessions.get().find((item) => item.id === id),
    refresh: (id) => sessions.refreshIds([id]),
    async readAttachment(sessionId, attachmentId, signal) {
      const { data } = await browserRequest<{ data: string }>(
        ctx,
        path(sessionId) + '/attachments/' + encodeURIComponent(attachmentId),
        { signal },
      );
      return data;
    },
    subscribe: sessions.subscribe,
    create: (workspace) => write(workspaceRoute(workspace, '/sessions'), 'POST', {}),
    async rename(id, title) {
      await write(path(id), 'PATCH', { title });
    },
    async remove(ids) {
      const { deleted } = await data<{ deleted: string[] }>('/sessions/delete', payload('POST', { ids }));
      await sessions.refreshIds(deleted);
    },
    search(query, signal) {
      return browserRequest<SessionSearchResult[]>(ctx, '/sessions/search?q=' + encodeURIComponent(query), {
        signal,
      });
    },
    async export(ids, signal) {
      return (await api('/sessions/export', { ...payload('POST', { ids }), signal })).blob();
    },
  };
  ctx.provide('miniSessions', service);
};

export default {
  inject: ['miniProjections'],
  provide: ['miniSessions'],
  apply: setup,
};
