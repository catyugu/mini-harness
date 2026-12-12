import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { workspaceEndpoints as endpoints } from '@mini-harness/workspaces/endpoints';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { WorkspacesData } from './index.ts';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';

const setup = async (ctx: Context) => {
  const store = new RemoteStore(ctx.fiber.signal, () => remoteCall(ctx, endpoints.list, {}));
  await store.refresh();
  ctx.miniProjections.register('workspaces', store);
  const workspaces: WorkspacesData = {
    getSnapshot: store.getSnapshot,
    find: (id) => store.getSnapshot().find((record) => record.id === id),
    subscribe: (listener) => store.subscribe(listener, ctx.fiber.signal),
    async create(path) {
      const record = await remoteCall(ctx, endpoints.create, { path });
      await store.refresh();
      return record;
    },
    async rename(id, name) {
      await remoteCall(ctx, endpoints.rename, { id, name });
      await store.refresh();
    },
    async remove(id) {
      await remoteCall(ctx, endpoints.remove, { id });
      await store.refresh();
    },
    async reorder(ids) {
      await remoteCall(ctx, endpoints.reorder, { ids });
      await store.refresh();
    },
    browse: (path, signal) => remoteCall(ctx, endpoints.directories, { path }, signal),
  };
  ctx.provide('miniWorkspaces', workspaces);
};

export default { inject: ['miniProjections'], provide: ['miniWorkspaces'], apply: setup };
