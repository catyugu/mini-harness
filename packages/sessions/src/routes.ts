import type { Context } from 'mini-harness/cordis';
import { HttpError, HttpReply, type RouteRequest } from '@mini-harness/transport/routes';
import { waitFor } from '@mini-harness/platform/wait';
import type { ConversationPermission } from './shared/identity.ts';
import { searchSessions } from './search.ts';

const validWorkspace = /^[a-f0-9]{32}$/;

export function registerRoutes(ctx: Context) {
  const sessions = ctx.harnessSessions;
  const add = (
    method: string,
    path: string,
    handler: Parameters<typeof ctx.harnessRoutes.register>[2],
    scope = ctx,
  ) => scope.effect(() => scope.harnessRoutes.register(method, path, handler));
  function permission(value: unknown): ConversationPermission {
    if (value !== 'standard' && value !== 'readOnly' && value !== 'fullAccess')
      throw new HttpError('invalid_input', 'Choose Standard, Read-only or Full access permission');
    return value;
  }
  async function create(body: RouteRequest['body'], workspaceId?: string | null) {
    const input = await body();
    workspaceId ??= input?.workspaceId;
    if (workspaceId != null && typeof workspaceId !== 'string')
      throw new HttpError('invalid_input', 'Invalid workspace ID');
    return new HttpReply(
      201,
      sessions.create({
        workspaceId,
        permission: input?.permission === undefined ? undefined : permission(input.permission),
      }),
    );
  }
  add('GET', '/api/sessions', () => sessions.list());
  add('GET', '/api/sessions/:id', ({ params: { id } }) => ({
    ...sessions.assertAvailable(id),
    waitingForUser: sessions.waitingForUser(id),
  }));
  add('GET', '/api/sessions/diagnostics', () => sessions.diagnostics());
  add('GET', '/api/sessions/search', ({ url, signal }) => {
    const query = (url.searchParams.get('q') ?? '').trim();
    if (query.length > 120) throw new HttpError('invalid_input', 'Search query is too long');
    return searchSessions(sessions, query, signal);
  });
  add('POST', '/api/sessions', ({ body }) => create(body));
  add('GET', '/api/sessions/:id/attachments/:attachment', ({ params }) => {
    const bytes = sessions.readAttachment(params.id, params.attachment);
    if (!bytes) throw new HttpError('not_found', 'Attachment not found');
    return { data: bytes.toString('base64') };
  });
  add('PATCH', '/api/sessions/:id', async ({ params, body }) => {
    const id = params.id,
      input = await body();
    if (typeof input?.title !== 'string' || !input.title.trim() || input.title.length > 140)
      throw new HttpError('invalid_input', 'Title must contain 1–140 characters');
    return sessions.rename(id, input.title.trim());
  });
  add('PATCH', '/api/sessions/:id/permissions', async ({ params, body }) => {
    const id = params.id,
      input = await body();
    return sessions.setPermission(id, permission(input?.permission));
  });
  add('POST', '/api/sessions/delete', async ({ body, signal }) => {
    const input = await body();
    return { deleted: await waitFor(sessions.delete(input?.ids), signal) };
  });
  add('POST', '/api/sessions/export', async ({ body, response }) => {
    const input = await body();
    if (!Array.isArray(input?.ids) || input.ids.length > 200)
      return new HttpReply(400, { error: 'Invalid selection' });
    const document = {
      version: 3,
      exportedAt: new Date().toISOString(),
      sessions: sessions.export(input.ids),
    };
    response.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="mini-harness-sessions.json"',
      'Cache-Control': 'no-store',
    });
    response.end(JSON.stringify(document, null, 2));
  });
  ctx.inject(['harnessWorkspaces'], (web) => {
    const workspace = (id: string) => {
      if (!validWorkspace.test(id)) throw new HttpError('not_found', 'Workspace not found');
      web.harnessWorkspaces.get(id);
      return id;
    };
    add('GET', '/api/workspaces/:id/sessions', ({ params }) => sessions.list(workspace(params.id)), web);
    add(
      'POST',
      '/api/workspaces/:id/sessions',
      ({ params, body }) => create(body, workspace(params.id)),
      web,
    );
  });
}
