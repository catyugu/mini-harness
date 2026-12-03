import { MessageExtensions } from './message-extensions.ts';
import type { Context } from 'mini-harness/cordis';
import { mountHistory } from './history.ts';
const setup = (ctx: Context) => {
  const extensions = new MessageExtensions();
  ctx.provide('miniMessages', extensions);
  ctx.effect(() =>
    ctx.miniSlots.register('conversation.history', (signal) => mountHistory(ctx, extensions, signal), {
      key: 'history',
    }),
  );
};
export default {
  inject: ['harnessBrowser', 'miniRunProjection', 'miniComposer', 'miniSlots'],
  provide: ['miniMessages'],
  apply: setup,
};
