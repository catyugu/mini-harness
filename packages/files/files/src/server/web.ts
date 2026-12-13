import type { Context, Plugin } from '@mini-harness/cordis';
import type {} from '@mini-harness/transport';
import { filesRemote } from '../index.ts';
import type { WorkspacePort } from '@mini-harness/workspaces';

export default {
  inject: ['harnessRoutes', 'harnessFiles', 'harnessWorkspaces'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const routes = ctx.harnessRoutes;
  const { harnessFiles: files } = ctx;
  const workspaces: WorkspacePort = ctx.harnessWorkspaces;
  routes.expose(filesRemote, {
    tree: async ({ id, sessionId, path = '.' }, { signal }) => {
      const workspace = await workspaces.files(id, sessionId ?? null, signal);
      return files.tree(workspace, path);
    },
    search: async ({ id, sessionId, q = '' }, { signal }) => {
      const workspace = await workspaces.files(id, sessionId ?? null, signal);
      return files.search(workspace, q, signal);
    },
  });
}
