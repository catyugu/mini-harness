import { modelRemote } from '@mini-harness/models';
import type { Context } from '@catyugu/mini-harness/cordis';
import { RemoteStore } from '@mini-harness/ui-runtime';
import type {} from '../index.ts';
import { en, zh } from './locale.ts';
import { registerModelControls } from './composer.tsx';
import { registerModelSettings } from './administration.tsx';

const setup = async (ctx: Context) => {
  const state = new RemoteStore(ctx.fiber.signal, () => ctx['remote.models'].directory({}));
  ctx.miniProjections.register('models', state);
  await state.refresh();
  const catalog = {
    getSnapshot: state.getSnapshot,
    subscribe: (listener: () => void) => state.subscribe(listener, ctx.fiber.signal),
    refresh: () => state.refresh(),
  };
  ctx.locale.register('models', { en, zh });
  ctx.provide('miniModels', catalog);
  ctx.inject(['miniComposer', 'miniSessions', 'miniSelection', 'miniSlots', 'locale'], registerModelControls);
  ctx.inject(['miniSettings', 'miniSlots', 'miniDialogs', 'locale'], registerModelSettings);
};

export default {
  inject: { 'remote.models': modelRemote, miniProjections: null, miniSlots: null, locale: null },
  provide: ['miniModels'],
  apply: setup,
};
