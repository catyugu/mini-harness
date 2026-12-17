import type { Plugin } from '@mini-harness/cordis';
import { observeHistoryAuthority } from '@mini-harness/sessions/authority';
import { AttachmentStore } from './storage.ts';

export default {
  inject: ['harnessState'],
  provide: ['harnessAttachments'],
  apply(ctx) {
    const { home } = ctx.harnessState.paths;
    const store = new AttachmentStore(home);
    ctx.inject(['harnessSessions'], (scope) =>
      observeHistoryAuthority(home, () => scope.harnessSessions.offline),
    );
    ctx.effect(() => () => store.close());
    ctx.provide('harnessAttachments', store);
  },
} satisfies Plugin.Object;
