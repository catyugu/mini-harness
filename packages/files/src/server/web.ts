import type { Plugin } from 'mini-harness/cordis';
import { workspaceFiles } from '@mini-harness/workspaces/file-scope';
import type { RoutePort } from '@mini-harness/transport/routes';

export default {
  inject: [
    'harnessRoutes',
    'harnessFiles',
    'harnessState',
    'harnessWorkspaces',
    'harnessProfileScopes',
    'harnessFileAccess',
  ],
  apply(ctx) {
    const routes: RoutePort = ctx.harnessRoutes;
    const { harnessFiles: files } = ctx;
    ctx.effect(() =>
      routes.register('GET', '/api/workspaces/:id/files/tree', async ({ params, url, signal }) => {
        const workspace = await workspaceFiles(ctx, params.id, url.searchParams.get('sessionId'), signal);
        return files.tree(workspace, url.searchParams.get('path') ?? '.');
      }),
    );
    ctx.effect(() =>
      routes.register('GET', '/api/workspaces/:id/files/search', async ({ params, url, signal }) => {
        const workspace = await workspaceFiles(ctx, params.id, url.searchParams.get('sessionId'), signal);
        return files.search(workspace, url.searchParams.get('q') ?? '', signal);
      }),
    );
  },
} satisfies Plugin.Object;
