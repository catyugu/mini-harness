import type {} from '@mini-harness/environment';
import type { Plugin } from '@mini-harness/cordis';
import { AttachmentStore } from './storage.ts';

export default {
  inject: ['harnessState'],
  provide: ['harnessAttachments'],
  apply(ctx) {
    ctx.provide('harnessAttachments', new AttachmentStore(ctx.harnessState.paths.home));
  },
} satisfies Plugin.Object;
