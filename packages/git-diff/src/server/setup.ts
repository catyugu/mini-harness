import { workspaceFiles } from '@mini-harness/workspaces/file-scope';
import type { Context } from 'mini-harness/cordis';
import { GitInspection } from './git.ts';

export function setup(ctx: Context) {
  const { harnessRoutes: routes } = ctx;
  ctx.effect(() =>
    routes.register('GET', '/api/workspaces/:id/files/changes', async ({ params, url, signal }) => {
      const { root, files } = await workspaceFiles(ctx, params.id, url.searchParams.get('sessionId'), signal);
      return new GitInspection(root, files, signal).changes();
    }),
  );
  ctx.effect(() =>
    routes.register('GET', '/api/workspaces/:id/files/diff', async ({ params, url, signal }) => {
      const { root, files } = await workspaceFiles(ctx, params.id, url.searchParams.get('sessionId'), signal);
      const path = url.searchParams.get('path') ?? '.';
      return new GitInspection(root, files, signal).diff(path);
    }),
  );
}
