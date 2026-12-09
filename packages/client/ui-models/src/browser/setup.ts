import './style.css';
import { browserRequest } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import type { ModelDirectory } from '@mini-harness/models/pi-provider';
import { imageInputError } from '@mini-harness/llm/selection';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { previewModel } from './selection.ts';
import type {} from './api.ts';
import { registerModelControls } from './composer.tsx';
import { registerModelSettings } from './administration.tsx';

const setup = async (ctx: Context) => {
  const state = new RemoteStore(() => browserRequest<ModelDirectory>(ctx, '/models'));
  ctx.miniProjections.register('models', state);
  await state.refresh();
  ctx.provide('miniModels', state);
  ctx.inject(['miniComposer', 'miniRunProjection', 'miniSlots'], registerModelControls);
  ctx.inject(['miniSettings', 'miniSettingsRegistry', 'miniDialogs'], registerModelSettings);
  ctx.inject(['miniComposer', 'miniRunProjection'], (composer) => {
    composer.on('composer/before-send', ({ model, attachments }) => {
      if (composer.miniRunProjection.running()) return;
      const selected = previewModel(composer, model === undefined ? {} : { model });
      if (!selected) return 'Choose a configured model before sending.';
      return imageInputError(
        selected,
        attachments?.filter(({ mimeType }) => mimeType.startsWith('image/')).length ?? 0,
      );
    });
  });
};

export default { inject: ['miniProjections'], provide: ['miniModels'], apply: setup };
