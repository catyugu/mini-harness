import type { Context, Plugin } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import type { RoutePort } from '@mini-harness/transport/routes';

export const metadata: PluginInfo = {
  title: 'Skills Web',
  description: 'Expose skills in the Web application.',
  browser: 'packages/skills/src/browser/setup.js',
};

export default {
  inject: ['harnessRoutes', 'harnessSkills', 'harnessWorkspaces', 'harnessProfileScopes', 'harnessSessions'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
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
}
