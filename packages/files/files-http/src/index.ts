import type { Plugin } from '@mini-harness/cordis';
import type { RoutePort } from '@mini-harness/transport';
import { filesRemote, type FilesPort } from '@mini-harness/files';
import type { WorkspacePort } from '@mini-harness/workspaces';

export default {
  inject: ['harnessRoutes', 'harnessFiles', 'harnessWorkspaces'],
  apply(ports: {
    harnessRoutes: Pick<RoutePort, 'expose'>;
    harnessFiles: FilesPort;
    harnessWorkspaces: Pick<WorkspacePort, 'files'>;
  }) {
    ports.harnessRoutes.expose(filesRemote, {
      tree: async ({ id, sessionId, path = '.' }, { signal }) =>
        ports.harnessFiles.tree(await ports.harnessWorkspaces.files(id, sessionId ?? null, signal), path),
      search: async ({ id, sessionId, q = '' }, { signal }) =>
        ports.harnessFiles.search(
          await ports.harnessWorkspaces.files(id, sessionId ?? null, signal),
          q,
          signal,
        ),
    });
  },
} satisfies Plugin.Object;
