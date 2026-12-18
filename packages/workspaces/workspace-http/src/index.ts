import { contributeFrontend } from '@mini-harness/frontend-contribution';
import { waitFor } from '@mini-harness/abort-wait';
import type { Plugin } from '@mini-harness/cordis';
import { workspaceRemote } from '@mini-harness/workspaces';
export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessWorkspaces'],
  apply(ctx) {
    contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/workspaces/frontend/browser');
    const { harnessRoutes: routes, harnessChanges: changes, harnessWorkspaces: workspaces } = ctx;
    changes.register('workspaces');
    changes.register('files');
    ctx.on('workspaces/changed', () => changes.invalidate('workspaces'));
    ctx.on('workspace/files-changed', (id) => changes.invalidate('files', id));
    routes.expose(workspaceRemote, {
      directories: ({ path = '' }) => workspaces.browse(path),
      list: () => workspaces.list(),
      reorder: ({ ids }) => workspaces.reorder(ids),
      create: ({ path, name }) => workspaces.register(path, name),
      rename: ({ id, name }) => workspaces.rename(id, name),
      remove: ({ id }, { signal }) => waitFor(workspaces.remove(id), signal),
    });
  },
} satisfies Plugin.Object;
