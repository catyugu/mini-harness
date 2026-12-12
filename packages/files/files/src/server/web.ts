import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import type { RoutePort } from '@mini-harness/transport/routes';
import { fileEndpoints as endpoints } from '../shared/endpoints.ts';
import type {} from '@mini-harness/workspaces/api';

export default {
  inject: ['harnessRoutes', 'harnessFiles', 'harnessWorkspaces'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  const { harnessFiles: files } = ctx;
  routes.register(endpoints.tree, async ({ id, sessionId, path = '.' }, { signal }) => {
    const workspace = await ctx.harnessWorkspaces.files(id, sessionId ?? null, signal);
    return files.tree(workspace, path);
  });
  routes.register(endpoints.search, async ({ id, sessionId, q = '' }, { signal }) => {
    const workspace = await ctx.harnessWorkspaces.files(id, sessionId ?? null, signal);
    return files.search(workspace, q, signal);
  });
}
