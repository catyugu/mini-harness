import { useSyncExternalStore } from 'react';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { ProviderManager } from './provider-manager.tsx';
import type { Context } from 'mini-harness/cordis';

export function registerModelSettings(ctx: Context) {
  const { miniSettings: settings, miniModels: models, miniDialogs: dialogs } = ctx;
  ctx.miniSettingsRegistry.registerSection({ id: 'model', title: 'Model', icon: 'model', order: 20 });
  ctx.miniSettingsRegistry.register(
    browserPluginId(ctx),
    {
      id: 'providers',
      sectionId: 'model',
      View({ signal }) {
        const snapshot = useSyncExternalStore(models.subscribe, models.get);
        return snapshot.canManageProviders ? (
          <ProviderManager
            confirm={(...args) => dialogs.confirm(...args)}
            refreshModels={() => models.refresh()}
            snapshot={snapshot}
            signal={signal}
          />
        ) : (
          <p className="hint">Models are provided by plugins.</p>
        );
      },
    },
    browserPluginSettings(ctx),
  );
  if (!models.get().models.some((model) => model.configured)) settings.open('model');
}
