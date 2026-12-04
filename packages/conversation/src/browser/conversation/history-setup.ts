import type { Context } from 'mini-harness/cordis';
import { mountHistory } from './history.ts';
const setup = (ctx: Context) => {
  ctx.effect(() =>
    ctx.miniSlots.register('conversation.history', (signal) => mountHistory(ctx, ctx.miniMessages, signal), {
      key: 'history',
    }),
  );
};
export default {
  inject: ['harnessBrowser', 'miniRunProjection', 'miniComposer', 'miniSlots', 'miniMessages'],
  apply: setup,
};
