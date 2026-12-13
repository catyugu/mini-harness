import { contributeFrontend } from '@mini-harness/platform/modules';
import { waitFor } from '@mini-harness/platform/wait';
import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import { workspaceEndpoints as endpoints } from '../shared/endpoints.ts';
export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessWorkspaces'],
  apply: setupRoutes,
} satisfies Plugin.Object;
function setupRoutes(ctx: Context) {
  contributeFrontend(ctx, 'web', '@catyugu/mini-harness/workspaces/frontend/web');
  const { harnessRoutes: routes, harnessChanges: changes, harnessWorkspaces: workspaces } = ctx;
  changes.register('workspaces');
  changes.register('files');
  ctx.on('workspaces/changed', () => changes.invalidate('workspaces'));
  ctx.on('workspace/files-changed', (id) => changes.invalidate('files', id));
  routes.register(endpoints.directories, ({ path = '' }) => workspaces.browse(path));
  routes.register(endpoints.list, () => workspaces.list());
  routes.register(endpoints.reorder, ({ ids }) => workspaces.reorder(ids));
  routes.register(endpoints.create, ({ path, name }) => workspaces.register(path, name));
  routes.register(endpoints.rename, ({ id, name }) => workspaces.rename(id, name));
  routes.register(endpoints.remove, ({ id }, { signal }) => waitFor(workspaces.remove(id), signal));
}
