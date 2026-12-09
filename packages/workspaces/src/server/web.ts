import { waitFor } from '@mini-harness/platform/wait';
import { HttpError, HttpReply, jsonObject } from '@mini-harness/transport/routes';
import type { Context, Plugin } from 'mini-harness/cordis';

export const metadata = {
  browser: 'packages/workspaces/src/browser/setup.js',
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
    return id;
  };
  routes.register('GET', '/api/workspaces/directories', ({ url }) =>
    workspaces.browse(url.searchParams.get('path') ?? ''),
  );
  routes.register('GET', '/api/workspaces', () => workspaces.list());
  routes.register('PUT', '/api/workspaces', async ({ body }) => {
    const { ids } = jsonObject(await body());
    if (!Array.isArray(ids) || !ids.every((id: unknown) => typeof id === 'string'))
      throw new HttpError('invalid_input', 'Order must include every registered workspace');
    return workspaces.reorder(ids);
  });
  routes.register('POST', '/api/workspaces', async ({ body }) => {
    const { path, name } = jsonObject(await body());
    if (typeof path !== 'string' || (name !== undefined && typeof name !== 'string'))
      throw new HttpError('invalid_input', 'Invalid workspace');
    return new HttpReply(201, workspaces.register(path, name));
  });
  routes.register('PATCH', '/api/workspaces/:id', async ({ params, body }) => {
    const { name } = jsonObject(await body());
    if (typeof name !== 'string') throw new HttpError('invalid_input', 'Invalid workspace name');
    return workspaces.rename(requireId(params.id), name);
  });
  routes.register('DELETE', '/api/workspaces/:id', ({ params, signal }) =>
    waitFor(workspaces.remove(requireId(params.id)), signal),
  );
}
