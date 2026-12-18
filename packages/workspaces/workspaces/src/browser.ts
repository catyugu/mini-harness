import { workspaceRemote } from './index.ts';
import type { Plugin } from '@mini-harness/cordis';
import type { WorkspacesData } from './client.ts';
import { RemoteStore } from '@mini-harness/ui-runtime';

export default {
  inject: { 'remote.workspaces': workspaceRemote, miniProjections: null },
  provide: ['miniWorkspaces'],
  async apply(ctx) {
    const remote = ctx['remote.workspaces'];
    const store = new RemoteStore(ctx.fiber.signal, () => remote.list({}));
    await store.refresh();
    ctx.miniProjections.register('workspaces', store);
    ctx.provide('miniWorkspaces', {
      getSnapshot: store.getSnapshot,
      find: (id) => store.getSnapshot().find((record) => record.id === id),
      subscribe: store.subscribe,
      async create(path) {
        const record = await remote.create({ path });
        await store.refresh();
        return record;
      },
      rename: (id, name) => remote.rename({ id, name }).then(store.refresh),
      remove: (id) => remote.remove({ id }).then(store.refresh),
      reorder: (ids) => remote.reorder({ ids }).then(store.refresh),
      browse: (path, signal) => remote.directories({ path }, signal),
    } satisfies WorkspacesData);
  },
} satisfies Plugin.Object;
