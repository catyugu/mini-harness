import { contributeFrontend } from '@mini-harness/frontend-contribution';
import { DomainError } from '@mini-harness/operation-error';
import { gitRemote } from './shared.ts';
import type { RoutePort } from '@mini-harness/transport';
import type { ProcessPort } from '@mini-harness/process';
import type { ProfileScopes } from '@mini-harness/scopes';
import type { Context, Plugin } from '@mini-harness/cordis';
import { GitInspection } from './server/git.ts';

function setup(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/git-diff/frontend/browser');
  const routes: Pick<RoutePort, 'expose'> = ctx.harnessRoutes;
  const workspaces = ctx.harnessWorkspaces;
  const scopes: ProfileScopes = ctx.harnessProfileScopes;
  async function inspection(id: string, sessionId: string | undefined, signal: AbortSignal) {
    const { root, files } = await workspaces.files(id, sessionId ?? null, signal);
    const scope = scopes.context(sessionId ? `session:${sessionId}` : `workspace:${id}`);
    const process: ProcessPort | undefined = scope.get('harnessProcess');
    if (!process) throw new DomainError('unavailable', 'Process execution is unavailable in this scope');
    return new GitInspection(root, files, process, signal);
  }
  routes.expose(gitRemote, {
    async changes({ id, sessionId }, { signal }) {
      return (await inspection(id, sessionId, signal)).changes();
    },
    async diff({ id, sessionId, path = '.' }, { signal }) {
      return (await inspection(id, sessionId, signal)).diff(path);
    },
  });
}

const plugin: Plugin.Object = {
  inject: ['harnessRoutes', 'harnessWorkspaces', 'harnessProfileScopes'],
  apply: setup,
};

export default plugin;
