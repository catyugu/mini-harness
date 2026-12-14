import { modelRemote } from '../index.ts';
import type { Context } from '@mini-harness/cordis';
import { RemoteStore } from '@mini-harness/ui-runtime';
import type { ModelsData } from '../client.ts';
import { en, zh } from './locale.ts';
import { registerModelControls } from './composer.tsx';

const setup = async (ctx: Context) => {
  const state = new RemoteStore(ctx.fiber.signal, () => ctx['remote.models'].directory({}));
  ctx.miniProjections.register('models', state);
  await state.refresh();
  const catalog: ModelsData = {
    getSnapshot: state.getSnapshot,
    subscribe: (listener: () => void) => state.subscribe(listener, ctx.fiber.signal),
  };
  ctx.locale.register('models', { en, zh });
  ctx.provide('miniModels', catalog);
  ctx.inject(['miniSettings'], (scope) => {
    if (!state.getSnapshot().models.some((model) => model.configured)) scope.miniSettings.open('model');
  });
  ctx.inject(['miniComposer', 'miniSessions', 'miniSelection', 'miniSlots', 'locale'], registerModelControls);
};

export default {
  inject: { 'remote.models': modelRemote, miniProjections: null, miniSlots: null, locale: null },
  provide: ['miniModels'],
  apply: setup,
};
