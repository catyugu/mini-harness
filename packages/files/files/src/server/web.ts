import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import type { RoutePort } from '@mini-harness/transport';
import { filesRemote } from '../index.ts';
import type {} from '@mini-harness/workspaces';

export default {
  inject: ['harnessRoutes', 'harnessFiles', 'harnessWorkspaces'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  const { harnessFiles: files } = ctx;
  routes.expose(filesRemote, {
    tree: async ({ id, sessionId, path = '.' }, { signal }) => {
      const workspace = await ctx.harnessWorkspaces.files(id, sessionId ?? null, signal);
      return files.tree(workspace, path);
    },
    search: async ({ id, sessionId, q = '' }, { signal }) => {
      const workspace = await ctx.harnessWorkspaces.files(id, sessionId ?? null, signal);
      return files.search(workspace, q, signal);
    },
  });
}
