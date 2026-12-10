import './form.css';
import type { Context } from 'mini-harness/cordis';
import type { SettingsContribution } from '@mini-harness/client-settings/browser/api';
import { browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { defaultContextSettings, type ContextSettings } from '@mini-harness/context-management/state';
import { ContextSettingsForm } from './form.tsx';

declare module 'mini-harness/cordis' {
  interface Context {
    miniContextDefaults(): ContextSettings;
  }
}

function setup(ctx: Context) {
  const configuration = browserPluginSettings(ctx);
  const read = () => configuration.read<ContextSettings>();
  ctx.provide('miniContextDefaults', read);
  ctx.inject(['miniSettingsRegistry', 'miniModels'], (settings) => {
    settings.miniSettingsRegistry.registerSection({
      id: 'context',
      title: 'Context',
      icon: 'file-text',
      order: 40,
    });
    const contribution: SettingsContribution = {
      id: 'context-management',
      sectionId: 'context',
      order: 10,
      View({ signal }) {
        return (
          <ContextSettingsForm
            models={settings.miniModels}
            initial={read()}
            signal={signal}
            write={(value) => configuration.patch({ ...value })}
            restore={async () => {
              await configuration.patch({ ...defaultContextSettings });
              return read();
            }}
          />
        );
      },
    };
    settings.miniSettingsRegistry.register(configuration.id, contribution, configuration);
  });
}

export default { provide: ['miniContextDefaults'], apply: setup };
