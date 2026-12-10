import { waitFor } from '@mini-harness/platform/wait';
import { HttpError, HttpReply } from '@mini-harness/transport/routes';
import type { Context, Plugin } from 'mini-harness/cordis';

export const metadata = {
  browser: 'packages/client/workspaces/src/browser/setup.js',
};

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessWorkspaces'],
  apply: setupRoutes,
} satisfies Plugin.Object;

const validId = /^[a-f0-9]{32}$/;

function setupRoutes(ctx: Context) {
  const { harnessRoutes: routes, harnessChanges: changes, harnessWorkspaces: workspaces } = ctx;
  changes.register('workspaces');
  changes.register('files');
  ctx.on('workspaces/changed', () => changes.invalidate('workspaces'));
  ctx.on('workspace/files-changed', (id) => changes.invalidate('files', id));

  const requireId = (id: string) => {
    if (!validId.test(id)) throw new HttpError('not_found', 'Workspace not found');
    workspaces.get(id);
    return id;
  };
  routes.register('GET', '/api/workspaces/directories', ({ url }) =>
    workspaces.browse(url.searchParams.get('path') ?? ''),
  );
  routes.register('GET', '/api/workspaces', () => workspaces.list());
  routes.register('PUT', '/api/workspaces', async ({ body }) => workspaces.reorder((await body())?.ids));
  routes.register('POST', '/api/workspaces', async ({ body }) => {
    const input = await body();
    return new HttpReply(201, workspaces.register(input?.path, input?.name));
  });
  routes.register('PATCH', '/api/workspaces/:id', async ({ params, body }) =>
    workspaces.rename(requireId(params.id), (await body())?.name),
  );
  routes.register('DELETE', '/api/workspaces/:id', ({ params, signal }) =>
    waitFor(workspaces.remove(requireId(params.id)), signal),
  );
}
