import { skillEndpoints as endpoints } from '../shared/endpoints.ts';
import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import type { RoutePort } from '@mini-harness/transport/routes';

export default {
  inject: ['harnessRoutes', 'harnessSkills', 'harnessWorkspaces', 'harnessProfileScopes', 'harnessSessions'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  const { harnessSkills: skills, harnessWorkspaces: workspaces, harnessSessions: sessions } = ctx;
  routes.register(endpoints.list, async ({ id, sessionId }, { signal }) => {
    const workspace = workspaces.get(id);
    if (sessionId) {
      if (sessions.get(sessionId)?.workspaceId !== workspace.id)
        throw new DomainError('not_found', 'Conversation not found');
      await ctx.harnessProfileScopes.resolve(`session:${sessionId}`, signal);
      signal.throwIfAborted();
      return skills.list(sessions.workingDirectory(sessionId));
    }
    return skills.list(workspaces.resolveRoot(workspace.path, workspace.id));
  });
}
