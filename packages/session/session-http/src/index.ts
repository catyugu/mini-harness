import type { Sessions } from '@mini-harness/sessions';
import type { Plugin } from '@mini-harness/cordis';
import type { RoutePort } from '@mini-harness/transport';
import type { WorkspacePort } from '@mini-harness/workspaces';
import { waitFor } from '@mini-harness/abort-wait';
import { sessionEndpoints as endpoints } from './shared.ts';
export default {
  inject: ['harnessRoutes', 'harnessSessions'],
  apply(ctx) {
    const routes: RoutePort = ctx.harnessRoutes;
    const sessions: Sessions = ctx.harnessSessions;
    routes.register(endpoints.status, () => ({
      pid: process.pid,
      sessionDiagnostics: sessions.diagnostics(),
    }));
    routes.register(endpoints.list, () => sessions.list());
    routes.register(endpoints.read, ({ id }) => sessions.assertAvailable(id));
    routes.register(endpoints.diagnostics, () => sessions.diagnostics());
    routes.register(endpoints.create, (input) => sessions.create(input));
    routes.register(endpoints.rename, ({ id, title }) => sessions.rename(id, title.trim()));
    routes.register(endpoints.delete, async ({ ids }, { signal }) => ({
      deleted: await waitFor(sessions.delete(ids), signal),
    }));
    ctx.inject(['harnessWorkspaces'], (scope) => {
      const routes = scope.harnessRoutes;
      const workspaces: WorkspacePort = scope.harnessWorkspaces;
      routes.register(endpoints.workspaceList, ({ id }) => sessions.list(workspaces.get(id).id));
      routes.register(endpoints.workspaceCreate, ({ id, ...input }) =>
        sessions.create({ ...input, workspaceId: workspaces.get(id).id }),
      );
    });
  },
} satisfies Plugin.Object;
