import { Service, type Context } from '@catyugu/mini-harness/cordis';
import { setupSessionData } from './session-data/session-data.ts';
import { Selection } from './selection.ts';
import { createComposerModel } from './conversation/composer-model.ts';
import { en, zh } from './locale.ts';
import { syncWorkspaceTabs } from './workspace/tabs.ts';

export default {
  inject: ['miniWorkspaces', 'miniProjections', 'locale'],
  provide: ['miniSessions', 'miniSelection', 'miniComposer'],
  async apply(ctx: Context) {
    ctx.locale.register('conversation', { en, zh });
    const followSelection = await setupSessionData(ctx);
    ctx.provide('miniSelection', new Selection(ctx));
    followSelection();
    ctx.provide('miniComposer', Service.track(createComposerModel(ctx)));
    ctx.inject(['miniTabs'], syncWorkspaceTabs);
  },
};
