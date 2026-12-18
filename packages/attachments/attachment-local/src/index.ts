import type { Context, Plugin } from '@mini-harness/cordis';
import type { Paths } from '@mini-harness/environment';
import { AttachmentStore } from './storage.ts';

export default {
  inject: ['harnessState'],
  provide: ['harnessAttachments'],
  apply(ctx: Pick<Context, 'provide'> & { harnessState: { paths: Pick<Paths, 'home'> } }) {
    ctx.provide('harnessAttachments', new AttachmentStore(ctx.harnessState.paths.home));
  },
} satisfies Plugin.Object;
