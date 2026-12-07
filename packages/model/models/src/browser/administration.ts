import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { providerManager } from './provider-manager.ts';
import type { Context } from 'mini-harness/cordis';

function setup(ctx: Context) {
  const { miniSettings: settings, miniModels: models } = ctx;
  ctx.miniSettingsRegistry.registerSection(
    { id: 'model', title: 'Model', icon: 'model', order: 20 },
    ctx.fiber.signal,
  );
  ctx.effect(() =>
    ctx.miniSettingsRegistry.register(
      browserPluginId(ctx),
      {
        id: 'providers',
        sectionId: 'model',
        render({ signal }) {
          const manager = providerManager(ctx, models.get, models.refresh, signal);
          settings.onClose(manager.reset, signal);
          models.subscribe(manager.render, signal);
          return manager.content;
        },
      },
      browserPluginSettings(ctx),
    ),
  );
  if (!models.get().models.some((model) => model.configured)) settings.open('model');
}

export default {
  inject: ['miniSettings', 'miniModels', 'miniSettingsRegistry'],
  apply: setup,
};
