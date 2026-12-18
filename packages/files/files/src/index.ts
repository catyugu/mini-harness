import type { RoutePort } from '@mini-harness/transport';
import type { Context, Plugin } from '@mini-harness/cordis';
import { filesRemote } from './shared.ts';

const plugin: Plugin.Object = {
  inject: ['harnessRoutes', 'harnessFiles', 'harnessWorkspaces'],
  apply({
    harnessRoutes,
    harnessWorkspaces,
    harnessFiles,
  }: Pick<Context, 'harnessFiles' | 'harnessWorkspaces'> & { harnessRoutes: Pick<RoutePort, 'expose'> }) {
    const workspace = (id: string, session: string | undefined, signal: AbortSignal) =>
      harnessWorkspaces.files(id, session ?? null, signal);
    harnessRoutes.expose(filesRemote, {
      tree: async ({ id, sessionId, path = '.' }, { signal }) =>
        harnessFiles.tree(await workspace(id, sessionId, signal), path),
      search: async ({ id, sessionId, q = '' }, { signal }) =>
        harnessFiles.search(await workspace(id, sessionId, signal), q, signal),
    });
  },
};

export default plugin;
