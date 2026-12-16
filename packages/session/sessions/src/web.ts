import { pipeline } from 'node:stream/promises';
import type { Context, Plugin } from '@mini-harness/cordis';
import { HttpError } from '@mini-harness/transport';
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
  const downloads = new Map<AbortController, { id: string; done: Promise<void> }>();
  ctx.effect(() =>
    sessions.registerResources({
      async drain(ids) {
        const selected = new Set(ids);
        await Promise.allSettled(
          [...downloads].flatMap(([controller, download]) => {
            if (!selected.has(download.id)) return [];
            controller.abort();
            return [download.done];
          }),
        );
      },
    }),
  );
  routes.register(endpoints.status, () => ({ pid: process.pid, sessionDiagnostics: sessions.diagnostics() }));
  routes.register(endpoints.list, () => sessions.list());
  routes.register(endpoints.read, ({ id }) => sessions.assertAvailable(id));
  routes.register(endpoints.diagnostics, () => sessions.diagnostics());
  routes.register(endpoints.create, (input) => sessions.create(input));
  routes.raw('GET', '/api/sessions/:id/attachments/:attachment', async ({ params, response, signal }) => {
    const original = sessions.openAttachment(params.id, params.attachment);
    if (!original) throw new HttpError('not_found', 'Attachment not found');
    response.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': original.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    const controller = new AbortController();
    const done = pipeline(original.body, response, { signal: AbortSignal.any([controller.signal, signal]) });
    downloads.set(controller, { id: params.id, done });
    try {
      await done;
    } finally {
      downloads.delete(controller);
    }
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
