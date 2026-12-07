import { browserRequest, data, payload } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import type { WorkspaceRecord } from '../shared/record.ts';
import type { WorkspacesData, DirectoryListing } from './api.ts';
import { workspaceRoute } from './route.ts';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';

const setup = async (ctx: Context) => {
  const store = new RemoteStore(() => browserRequest<WorkspaceRecord[]>(ctx, '/workspaces'));
  await store.refresh();
  ctx.effect(() => ctx.miniProjections.register('workspaces', store));
  const workspaces: WorkspacesData = {
    get: store.get,
    find: (id) => store.get().find((record) => record.id === id),
    subscribe: store.subscribe,
    async create(path) {
      const record = await data<WorkspaceRecord>('/workspaces', payload('POST', { path }));
      await store.refresh();
      return record;
    },
    async rename(id, name) {
      await data(workspaceRoute(id), payload('PATCH', { name }));
      await store.refresh();
    },
    async remove(id) {
      await data(workspaceRoute(id), { method: 'DELETE' });
      await store.refresh();
    },
    async reorder(ids) {
      await data('/workspaces', payload('PUT', { ids }));
      await store.refresh();
    },
    browse: (path, signal) =>
      browserRequest<DirectoryListing>(ctx, '/workspaces/directories?path=' + encodeURIComponent(path), {
        signal,
      }),
  };
  ctx.provide('miniWorkspaces', workspaces);
};

export default { inject: ['miniProjections'], provide: ['miniWorkspaces'], apply: setup };
