import './style.css';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { modelEndpoints } from '@mini-harness/models/endpoints';
import type { Context } from 'mini-harness/cordis';
import { isRunning } from '@mini-harness/conversation-execution/stream';
import { imageInputError } from '@mini-harness/llm/selection';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { previewModel } from './selection.ts';
import type {} from './api.ts';
import { registerModelPicker } from './picker.tsx';
import { registerModelControls } from './composer.tsx';
import { registerModelSettings } from './administration.tsx';
import { en, zh } from './locale.ts';

const setup = async (ctx: Context) => {
  const state = new RemoteStore(() => remoteCall(ctx, modelEndpoints.directory, {}));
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
  ctx.inject(['miniComposer', 'miniSessions', 'miniSelection', 'locale'], (composer) => {
    const lifetimes = new WeakMap<AbortSignal, AbortSignal>();
    composer.on('composer/before-send', ({ model, attachments }) => {
      const selection = composer.miniSelection;
      const id = selection.activeConversation;
      let signal = lifetimes.get(selection.signal);
      if (!signal) {
        signal = AbortSignal.any([selection.signal, composer.fiber.signal]);
        lifetimes.set(selection.signal, signal);
      }
      const state = id ? composer.miniSessions.acquire(id, signal).getSnapshot() : undefined;
      if (isRunning(state?.run)) return;
      const selected = previewModel(
        composer.miniModels.getSnapshot(),
        state?.history?.selection?.model,
        model === undefined ? {} : { model },
      );
      if (!selected) return { en: en.chooseConfigured, zh: zh.chooseConfigured };
      if (
        imageInputError(
          selected,
          attachments?.filter(({ mimeType }) => mimeType.startsWith('image/')).length ?? 0,
        )
      )
        return { en: en.imageUnsupported, zh: zh.imageUnsupported };
    });
  });
};

export default { inject: ['miniProjections', 'miniSlots', 'locale'], provide: ['miniModels'], apply: setup };
