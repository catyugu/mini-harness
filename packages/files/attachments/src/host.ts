import type { Plugin } from '@mini-harness/cordis';
import { AttachmentStore } from './storage.ts';

export default {
  inject: ['harnessSessions', 'harnessState'],
  provide: ['harnessAttachments'],
  apply(ctx) {
    const sessions = ctx.harnessSessions;
    const store = new AttachmentStore(ctx.harnessState.paths.home, sessions);
    ctx.effect(() => () => store.close());
    store.recover();
    ctx.provide('harnessAttachments', store);
    ctx.on('session/retain', (id, refs, source) => store.retain(id, refs, source));
    ctx.on('session/resource-available', (id, key) => store.size(id, key) !== undefined);
    ctx.on('session/export', (id, keys) =>
      Object.fromEntries(
        Array.from(keys, (key) => {
          const bytes = store.read(id, key);
          if (!bytes) throw new Error('Missing uploaded attachment: ' + key);
          return [key, bytes.toString('base64')];
        }),
      ),
    );
    ctx.effect(() => sessions.registerResources({ release: (ids) => store.release(ids) }));
  },
} satisfies Plugin.Object;
