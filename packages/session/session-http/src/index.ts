import type {} from '@mini-harness/sessions';
import type { Context, Plugin } from '@mini-harness/cordis';
import { waitFor } from '@mini-harness/abort-wait';
import { sessionEndpoints as endpoints } from './shared.ts';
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
  routes.register(endpoints.rename, ({ id, title }) => sessions.rename(id, title.trim()));
  routes.register(endpoints.delete, async ({ ids }, { signal }) => ({
    deleted: await waitFor(sessions.delete(ids), signal),
  }));
}
function setupWorkspaceRoutes(ctx: Context) {
  const { harnessRoutes: routes, harnessSessions: sessions, harnessWorkspaces: workspaces } = ctx;
  routes.register(endpoints.workspaceList, ({ id }) => sessions.list(workspaces.get(id).id));
  routes.register(endpoints.workspaceCreate, ({ id, ...input }) =>
    sessions.create({ ...input, workspaceId: workspaces.get(id).id }),
  );
}
