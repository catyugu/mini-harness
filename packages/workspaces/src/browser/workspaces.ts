import { remoteService } from '@mini-harness/transport/client';
import { workspaceRemote } from '../index.ts';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { WorkspacesData } from './client.ts';
import { RemoteStore } from '@mini-harness/ui-runtime';

const setup = async (ctx: Context) => {
  const remote = remoteService(ctx, workspaceRemote);
  const store = new RemoteStore(ctx.fiber.signal, () => remote.list({}));
  await store.refresh();
  ctx.miniProjections.register('workspaces', store);
  const workspaces: WorkspacesData = {
    getSnapshot: store.getSnapshot,
    find: (id) => store.getSnapshot().find((record) => record.id === id),
    subscribe: (listener) => store.subscribe(listener, ctx.fiber.signal),
    async create(path) {
      const record = await remote.create({ path });
      await store.refresh();
      return record;
    },
    async rename(id, name) {
      await remote.rename({ id, name });
      await store.refresh();
    },
    async remove(id) {
      await remote.remove({ id });
      await store.refresh();
    },
    async reorder(ids) {
      await remote.reorder({ ids });
      await store.refresh();
    },
    browse: (path, signal) => remote.directories({ path }, signal),
  };
  ctx.provide('miniWorkspaces', workspaces);
};

export default {
  inject: [workspaceRemote.key, 'miniProjections'],
  provide: ['miniWorkspaces'],
  apply: setup,
};
