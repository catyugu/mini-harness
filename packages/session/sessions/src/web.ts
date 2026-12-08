import type { Context, Plugin } from 'mini-harness/cordis';
import { HttpError, HttpReply, type RouteHandler, type RouteRequest } from '@mini-harness/transport/routes';
import { waitFor } from '@mini-harness/platform/wait';
import type { Sessions } from './records.ts';

async function createSession(sessions: Sessions, body: RouteRequest['body'], workspaceId?: string) {
  const input = await body();
  const requested: unknown = workspaceId ?? input?.workspaceId;
  if (requested != null && typeof requested !== 'string')
    throw new HttpError('invalid_input', 'Invalid workspace ID');
  const options: unknown = input?.options;
  if (options !== undefined && (!options || typeof options !== 'object' || Array.isArray(options)))
    throw new HttpError('invalid_input', 'Session options must be an object');
  return new HttpReply(
    201,
    await sessions.create({
      workspaceId: requested,
      options: options as Record<string, unknown> | undefined,
    }),
  );
}

export default {
  inject: ['harnessRoutes', 'harnessSessions'],
  apply(ctx) {
    setupRoutes(ctx);
    ctx.inject(['harnessWorkspaces'], setupWorkspaceRoutes);
  },
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const { harnessRoutes: routes, harnessSessions: sessions } = ctx;
  const add = (method: string, path: string, handler: RouteHandler) =>
    ctx.effect(() => routes.register(method, path, handler));
  add('GET', '/api/status', () => ({ pid: process.pid, sessionDiagnostics: sessions.diagnostics() }));
  add('GET', '/api/sessions', () => sessions.list());
  add('GET', '/api/sessions/:id', ({ params: { id } }) => sessions.assertAvailable(id));
  add('GET', '/api/sessions/diagnostics', () => sessions.diagnostics());
  add('POST', '/api/sessions', ({ body }) => createSession(sessions, body));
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
  add('POST', '/api/sessions/delete', async ({ body, signal }) => {
    const input = await body();
    return { deleted: await waitFor(sessions.delete(input?.ids), signal) };
  });
  add('POST', '/api/sessions/export', async ({ body, response }) => {
    const input = await body();
    if (!Array.isArray(input?.ids) || input.ids.length > 200)
      return new HttpReply(400, { error: 'Invalid selection' });
    const document = {
      version: 4,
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
}

const validWorkspace = /^[a-f0-9]{32}$/;

function setupWorkspaceRoutes(ctx: Context) {
  const { harnessRoutes: routes, harnessSessions: sessions, harnessWorkspaces: workspaces } = ctx;
  function workspace(id: string) {
    if (!validWorkspace.test(id)) throw new HttpError('not_found', 'Workspace not found');
    return workspaces.get(id).id;
  }
  ctx.effect(() =>
    routes.register('GET', '/api/workspaces/:id/sessions', ({ params }) =>
      sessions.list(workspace(params.id)),
    ),
  );
  ctx.effect(() =>
    routes.register('POST', '/api/workspaces/:id/sessions', ({ params, body }) =>
      createSession(sessions, body, workspace(params.id)),
    ),
  );
}
