import type { Context } from 'mini-harness/cordis';
import { setupSessionData } from './session-data/setup.ts';
import { Selection } from './selection.ts';
import { MessageExtensions } from './conversation/message-extensions.ts';
import { createRunProjection } from './conversation/run-projection.ts';
import { createComposerModel } from './conversation/composer-model.ts';
import { syncWorkspaceTabs } from './workspace/tabs.ts';

export default {
  inject: ['miniWorkspaces', 'miniProjections'],
  provide: ['miniSessions', 'miniSelection', 'miniMessages', 'miniRunProjection', 'miniComposer'],
  async apply(ctx: Context) {
    await setupSessionData(ctx);
    ctx.provide('miniSelection', new Selection(ctx.miniSessions, ctx.miniWorkspaces, ctx.fiber.signal));
    ctx.provide('miniMessages', new MessageExtensions());
    ctx.provide('miniRunProjection', createRunProjection(ctx));
    ctx.provide('miniComposer', createComposerModel(ctx));
    ctx.inject(['miniTabs'], syncWorkspaceTabs);
  },
};
