import type { Context, Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import type { RoutePort } from '@mini-harness/transport/routes';
import { workspaceFiles } from '@mini-harness/workspaces/file-scope';
import base, { metadata as baseMetadata } from '../manifest.ts';

export const metadata: PluginInfo = {
  ...baseMetadata,
  browser: 'packages/files/src/browser/setup.js',
  browserStyles: ['packages/files/src/browser/style.css'],
};

export default {
  ...base,
  apply(ctx, config) {
    base.apply(ctx, config);
    ctx.inject(['harnessRoutes', 'harnessFiles', 'harnessWorkspaces', 'harnessProfileScopes'], setupRoutes);
  },
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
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
}
