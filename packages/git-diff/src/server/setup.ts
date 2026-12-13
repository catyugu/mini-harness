import { gitEndpoints as endpoints } from '../index.ts';
import type {} from '@mini-harness/workspaces';
import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import { GitInspection } from './git.ts';

function setup(ctx: Context) {
  const { harnessRoutes: routes } = ctx;
  routes.register(endpoints.changes, async ({ id, sessionId }, { signal }) => {
    const { root, files } = await ctx.harnessWorkspaces.files(id, sessionId ?? null, signal);
    return new GitInspection(root, files, signal).changes();
  });
  routes.register(endpoints.diff, async ({ id, sessionId, path = '.' }, { signal }) => {
    const { root, files } = await ctx.harnessWorkspaces.files(id, sessionId ?? null, signal);
    return new GitInspection(root, files, signal).diff(path);
  });
}

const plugin: Plugin.Object = {
  inject: ['harnessRoutes', 'harnessWorkspaces', 'harnessProfileScopes', 'harnessFileAccess'],
  apply: setup,
};

export default plugin;

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/git-diff/browser-manifest',
    entry: '@catyugu/mini-harness/git-diff/frontend/web',
  },
};
