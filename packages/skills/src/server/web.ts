import type { Plugin } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import type { RoutePort } from '@mini-harness/transport/routes';

export default {
  inject: ['harnessRoutes', 'harnessSkills', 'harnessWorkspaces', 'harnessSessions', 'harnessProfileScopes'],
  apply(ctx) {
    const routes: RoutePort = ctx.harnessRoutes;
    const { harnessSkills: skills, harnessWorkspaces: workspaces, harnessSessions: sessions } = ctx;
    ctx.effect(() =>
      routes.register('GET', '/api/workspaces/:id/skills', async ({ params, url, signal }) => {
        const workspace = workspaces.get(params.id);
        const sessionId = url.searchParams.get('sessionId');
        if (sessionId) {
          if (sessions.get(sessionId)?.workspaceId !== workspace.id)
            throw new DomainError('not_found', 'Conversation not found');
          await ctx.harnessProfileScopes.prepare(`session:${sessionId}`, signal);
          signal.throwIfAborted();
          return skills.list(sessions.workspacePath(sessionId));
        }
        return skills.list(workspaces.resolveRoot(workspace.path, workspace.id));
      }),
    );
  },
} satisfies Plugin.Object;
