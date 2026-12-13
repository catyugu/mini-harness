import { contributeFrontend } from '@mini-harness/platform/modules';
import { gitRemote } from '../index.ts';
import type {} from '@mini-harness/workspaces';
import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import { GitInspection } from './git.ts';

function setup(ctx: Context) {
  contributeFrontend(ctx, 'web', '@catyugu/mini-harness/git-diff/frontend/web');
  const { harnessRoutes: routes } = ctx;
  routes.expose(gitRemote, {
    async changes({ id, sessionId }, { signal }) {
      const { root, files } = await ctx.harnessWorkspaces.files(id, sessionId ?? null, signal);
      return new GitInspection(root, files, signal).changes();
    },
    async diff({ id, sessionId, path = '.' }, { signal }) {
      const { root, files } = await ctx.harnessWorkspaces.files(id, sessionId ?? null, signal);
      return new GitInspection(root, files, signal).diff(path);
    },
  });
}

const plugin: Plugin.Object = {
  inject: ['harnessRoutes', 'harnessWorkspaces', 'harnessProfileScopes', 'harnessFileAccess'],
  apply: setup,
};

export default plugin;
