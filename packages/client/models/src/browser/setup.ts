import './style.css';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { modelEndpoints } from '@mini-harness/models/endpoints';
import type { Context } from 'mini-harness/cordis';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import type {} from './api.ts';
import { registerModelPicker } from './picker.tsx';
import { registerModelControls } from './composer.tsx';
import { registerModelSettings } from './administration.tsx';

const setup = async (ctx: Context) => {
  const state = new RemoteStore(ctx.fiber.signal, () => remoteCall(ctx, modelEndpoints.directory, {}));
  ctx.miniProjections.register('models', state);
  await state.refresh();
  const catalog = {
    getSnapshot: state.getSnapshot,
    subscribe: (listener: () => void) => state.subscribe(listener, ctx.fiber.signal),
    refresh: () => state.refresh(),
  };
  registerModelPicker(ctx, catalog);
  ctx.provide('miniModels', catalog);
  ctx.inject(['miniComposer', 'miniSessions', 'miniSelection', 'miniSlots', 'locale'], registerModelControls);
  ctx.inject(['miniSettings', 'miniSlots', 'miniDialogs', 'locale'], registerModelSettings);
};

export default { inject: ['miniProjections', 'miniSlots', 'locale'], provide: ['miniModels'], apply: setup };
