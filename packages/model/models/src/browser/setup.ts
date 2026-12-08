import { browserRequest } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import type { ModelChoice } from '@mini-harness/llm/vocabulary';
import type { ModelSummary } from '../shared/catalog.ts';
import type { ProviderInfo, ProtocolInfo } from '../shared/pi-provider.ts';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { previewModel } from './selection.ts';
import type { ModelsData } from './api.ts';
import { registerModelControls } from './composer.tsx';
import { registerModelSettings } from './administration.tsx';

const setup = async (ctx: Context) => {
  const state = new RemoteStore(() =>
    browserRequest<{
      models: ModelSummary[];
      providers: ProviderInfo[];
      recent: ModelChoice | null;
      canManageProviders: boolean;
      protocols: ProtocolInfo[];
    }>(ctx, '/models'),
  );
  ctx.miniProjections.register('models', state);
  await state.refresh();
  const models: ModelsData = {
    get: state.get,
    subscribe: state.subscribe,
    refresh: state.refresh,
  };
  ctx.provide('miniModels', models);
  ctx.inject(['miniComposer', 'miniRunProjection', 'miniSlots'], registerModelControls);
  ctx.inject(['miniSettings', 'miniSettingsRegistry', 'miniDialogs'], registerModelSettings);
  ctx.inject(['miniComposer', 'miniRunProjection'], (composer) => {
    composer.on('composer/before-send', ({ model, attachments }) => {
      if (composer.miniRunProjection.running()) return;
      const selected = previewModel(
        models.get(),
        model === undefined ? {} : { model },
        composer.miniRunProjection.get().history?.model,
      );
      if (!selected) return 'Choose a configured model before sending.';
      if (
        !selected.input.includes('image') &&
        attachments?.some(({ mimeType }) => mimeType.startsWith('image/'))
      )
        return 'The selected model does not support image input. Choose an image-capable model and retry.';
    });
  });
};

export default { inject: ['miniProjections'], provide: ['miniModels'], apply: setup };
