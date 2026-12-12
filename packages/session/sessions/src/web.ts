import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import { HttpError } from '@mini-harness/transport/routes';
import { Check } from '@mini-harness/transport/endpoint';
import { waitFor } from '@mini-harness/platform/wait';
import { sessionEndpoints as endpoints, ExportSelectionSchema } from './shared/endpoints.ts';
export default {
  inject: ['harnessRoutes', 'harnessSessions'],
  apply(ctx) {
    setupRoutes(ctx);
    ctx.inject(['harnessWorkspaces'], setupWorkspaceRoutes);
  },
} satisfies Plugin.Object;
function setupRoutes(ctx: Context) {
  const { harnessRoutes: routes, harnessSessions: sessions } = ctx;
  routes.register(endpoints.status, () => ({ pid: process.pid, sessionDiagnostics: sessions.diagnostics() }));
  routes.register(endpoints.list, () => sessions.list());
  routes.register(endpoints.read, ({ id }) => sessions.assertAvailable(id));
  routes.register(endpoints.diagnostics, () => sessions.diagnostics());
  routes.register(endpoints.create, (input) => sessions.create(input));
  routes.register(endpoints.attachment, ({ id, attachment }) => {
    const bytes = sessions.readAttachment(id, attachment);
    if (!bytes) throw new HttpError('not_found', 'Attachment not found');
    return { data: bytes.toString('base64') };
  });
  routes.register(endpoints.rename, ({ id, title }) => sessions.rename(id, title.trim()));
  routes.register(endpoints.delete, async ({ ids }, { signal }) => ({
    deleted: await waitFor(sessions.delete(ids), signal),
  }));
  routes.raw('POST', '/api/sessions/export', async ({ body, response }) => {
    const input = await body();
    if (!Check(ExportSelectionSchema, input)) throw new HttpError('invalid_input', 'Invalid selection');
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
function setupWorkspaceRoutes(ctx: Context) {
  const { harnessRoutes: routes, harnessSessions: sessions, harnessWorkspaces: workspaces } = ctx;
  routes.register(endpoints.workspaceList, ({ id }) => sessions.list(workspaces.get(id).id));
  routes.register(endpoints.workspaceCreate, ({ id, ...input }) =>
    sessions.create({ ...input, workspaceId: workspaces.get(id).id }),
  );
}
