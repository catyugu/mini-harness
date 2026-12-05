import type { Context } from 'mini-harness/cordis';
import { createComposerModel } from './composer-model.ts';
import { mountComposer } from './composer-view.ts';

export default {
  inject: ['miniConversation', 'miniRunProjection', 'miniSelection', 'miniSessions'],
  provide: ['miniComposer'],
  apply(ctx: Context) {
    ctx.provide('miniComposer', createComposerModel(ctx));
    ctx.inject(['harnessBrowser', 'miniComposer', 'miniSlots', 'miniPrimitives'], (browser) => {
      browser.effect(() =>
        browser.miniSlots.register('conversation.composer-view', (signal) => mountComposer(browser, signal), {
          key: 'composer',
        }),
      );
    });
  },
};
