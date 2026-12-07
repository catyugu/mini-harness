import type { Context } from 'mini-harness/cordis';
import { createComposerModel } from './composer-model.ts';

export default {
  inject: ['miniConversation', 'miniRunProjection', 'miniSelection', 'miniSessions'],
  provide: ['miniComposer'],
  apply(ctx: Context) {
    ctx.provide('miniComposer', createComposerModel(ctx));
  },
};
