import { skillsRemote } from '@mini-harness/skills/shared';
import type { Skills } from '@mini-harness/skills';
import type { Plugin } from '@mini-harness/cordis';
import type { Sessions } from '@mini-harness/sessions';
import type { ProfileScopes } from '@mini-harness/scopes';
import type { WorkspacePort } from '@mini-harness/workspaces';
import { DomainError } from '@mini-harness/operation-error';
import type { RoutePort } from '@mini-harness/transport';

export default {
  inject: ['harnessRoutes', 'harnessSkills', 'harnessWorkspaces', 'harnessProfileScopes', 'harnessSessions'],
  apply(ports: {
    harnessRoutes: Pick<RoutePort, 'expose'>;
    harnessSkills: Skills;
    harnessWorkspaces: Pick<WorkspacePort, 'get' | 'resolveRoot'>;
    harnessProfileScopes: Pick<ProfileScopes, 'resolve'>;
    harnessSessions: Pick<Sessions, 'get' | 'workingDirectory'>;
  }) {
    ports.harnessRoutes.expose(skillsRemote, {
      list: async ({ id, sessionId }, { signal }) => {
        const workspace = ports.harnessWorkspaces.get(id);
        if (sessionId) {
          if (ports.harnessSessions.get(sessionId)?.workspaceId !== workspace.id)
            throw new DomainError('not_found', 'Conversation not found');
          await ports.harnessProfileScopes.resolve(`session:${sessionId}`, signal);
          signal.throwIfAborted();
          return ports.harnessSkills.list(ports.harnessSessions.workingDirectory(sessionId));
        }
        return ports.harnessSkills.list(ports.harnessWorkspaces.resolveRoot(workspace.path, workspace.id));
      },
    });
  },
} satisfies Plugin.Object;
