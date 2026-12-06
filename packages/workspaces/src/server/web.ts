import { waitFor } from '@mini-harness/platform/wait';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { HttpError, HttpReply, type RouteHandler } from '@mini-harness/transport/routes';
import type { Context, Plugin } from 'mini-harness/cordis';
import base, { metadata as baseMetadata } from '../manifests/workspaces.ts';

export const metadata: PluginInfo = {
  ...baseMetadata,
  browser: 'packages/workspaces/src/browser/setup.js',
};

export default {
  ...base,
  apply(ctx, config) {
    base.apply(ctx, config);
    ctx.inject(['harnessRoutes', 'harnessChanges', 'harnessWorkspaces'], setupRoutes);
  },
} satisfies Plugin.Object;

const validId = /^[a-f0-9]{32}$/;

function setupRoutes(ctx: Context) {
  const { harnessRoutes: routes, harnessChanges: changes, harnessWorkspaces: workspaces } = ctx;
  ctx.effect(() => changes.register('workspaces'));
  ctx.effect(() => changes.register('files'));
  ctx.on('workspaces/changed', () => changes.invalidate('workspaces'));
  ctx.on('workspace/files-changed', (id) => changes.invalidate('files', id));

  const add = (method: string, path: string, handler: RouteHandler) =>
    ctx.effect(() => routes.register(method, path, handler));
  const requireId = (id: string) => {
    if (!validId.test(id)) throw new HttpError('not_found', 'Workspace not found');
    workspaces.get(id);
    return id;
  };
  add('GET', '/api/workspaces/directories', ({ url }) =>
    workspaces.browse(url.searchParams.get('path') ?? ''),
  );
  add('GET', '/api/workspaces', () => workspaces.list());
  add('PUT', '/api/workspaces', async ({ body }) => workspaces.reorder((await body())?.ids));
  add('POST', '/api/workspaces', async ({ body }) => {
    const input = await body();
    return new HttpReply(201, workspaces.register(input?.path, input?.name));
  });
  add('PATCH', '/api/workspaces/:id', async ({ params, body }) =>
    workspaces.rename(requireId(params.id), (await body())?.name),
  );
  add('DELETE', '/api/workspaces/:id', ({ params, signal }) =>
    waitFor(workspaces.remove(requireId(params.id)), signal),
  );
}
