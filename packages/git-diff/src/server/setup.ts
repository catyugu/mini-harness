import { gitEndpoints as endpoints } from '../shared/endpoints.ts';
import type {} from '@mini-harness/workspaces/api';
import type { Context } from '@catyugu/mini-harness/cordis';
import { GitInspection } from './git.ts';

export function setup(ctx: Context) {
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
