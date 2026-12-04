import { api, browserRequest, payload } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import type { SessionSummary } from '../../shared/api.ts';
import type { SessionRecord, SessionSearchResult } from '@mini-harness/sessions/identity';
import { workspaceRoute } from '@mini-harness/workspaces/browser/route';
import type { SessionsData } from './api.ts';
import type { ConversationBrowserPort } from '../navigation-api.ts';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { Selection } from '../selection.ts';

const setup = async (ctx: Context) => {
  const signal = ctx.fiber.signal;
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
  const selection = new Selection();
  ctx.effect(() => () => selection.dispose());
  const workspaces = ctx.miniWorkspaces;
  selection.reconcileWorkspace(workspaces.get());
  workspaces.subscribe(() => selection.reconcileWorkspace(workspaces.get()), signal);
  const report = (message: string | Error) =>
    selection.dispatchEvent(new CustomEvent('feedback', { detail: message }));
  window.addEventListener(
    'mini-harness:error',
    (event: Event) => {
      if (event instanceof CustomEvent && event.detail instanceof Error) report(event.detail);
    },
    { signal },
  );
  const browser: ConversationBrowserPort = {
    workspace: selection.scope,
    workspaceRecord: (id) => workspaces.get().find((record) => record.id === id),
    session: (id = selection.activeConversation) => sessions.get().find((item) => item.id === id),
    onConversationChange(listener, signal) {
      selection.subscribe(listener, signal);
      sessions.subscribe(listener, signal);
    },
    openConversation: (id) => selection.dispatchEvent(new CustomEvent('open', { detail: id })),
    report,
  };
  ctx.effect(() => ctx.miniProjections.register('sessions', sessions));
  const path = (id: string) => '/sessions/' + encodeURIComponent(id);
  async function write(path: string, method: 'POST' | 'PATCH', body: unknown) {
    const record = await browserRequest<SessionRecord>(ctx, path, payload(method, body));
    await sessions.refreshIds([record.id]);
    return record;
  }
  const data: SessionsData = {
    get: sessions.get,
    subscribe: sessions.subscribe,
    create: (workspace) => write(workspaceRoute(workspace, '/sessions'), 'POST', {}),
    async rename(id, title) {
      await write(path(id), 'PATCH', { title });
    },
    permission: (id, signal) => browserRequest(ctx, path(id) + '/permissions', { signal }),
    async setPermission(id, permission) {
      await browserRequest(ctx, path(id) + '/permissions', payload('PATCH', { permission }));
    },
    async remove(ids) {
      const { deleted } = await browserRequest<{ deleted: string[] }>(
        ctx,
        '/sessions/delete',
        payload('POST', { ids }),
      );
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
  ctx.provide('miniSessions', data);
  ctx.provide('miniSelection', selection);
  ctx.provide('harnessBrowser', browser);
};

export default {
  inject: ['miniProjections', 'miniWorkspaces'],
  provide: ['miniSessions', 'miniSelection', 'harnessBrowser'],
  apply: setup,
};
