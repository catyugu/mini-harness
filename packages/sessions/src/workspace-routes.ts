import type { Plugin } from 'mini-harness/cordis';
import { HttpError } from '@mini-harness/transport/routes';
import { createSession } from './routes.ts';

const validWorkspace = /^[a-f0-9]{32}$/;

export default {
  inject: ['harnessRoutes', 'harnessSessions', 'harnessWorkspaces'],
  apply(ctx) {
    const { harnessRoutes: routes, harnessSessions: sessions, harnessWorkspaces: workspaces } = ctx;
    function workspace(id: string) {
      if (!validWorkspace.test(id)) throw new HttpError('not_found', 'Workspace not found');
      return workspaces.get(id).id;
    }
    ctx.effect(() =>
      routes.register('GET', '/api/workspaces/:id/sessions', ({ params }) =>
        sessions.list(workspace(params.id)),
      ),
    );
    ctx.effect(() =>
      routes.register('POST', '/api/workspaces/:id/sessions', ({ params, body }) =>
        createSession(sessions, body, workspace(params.id)),
      ),
    );
  },
} satisfies Plugin.Object;
