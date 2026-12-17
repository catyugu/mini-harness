import type { Plugin } from '@mini-harness/cordis';
import { AttachmentStore } from './storage.ts';

export default {
  inject: ['harnessState'],
  provide: ['harnessAttachments'],
  apply(ctx) {
    const store = new AttachmentStore(ctx.harnessState.paths.home);
    ctx.effect(() => () => store.close());
    ctx.provide('harnessAttachments', store);
  },
} satisfies Plugin.Object;
