import './style.css';
import './foundation.css';
import { SettingsSelect } from '@mini-harness/client-settings/browser/configuration-field';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import type { Context } from 'mini-harness/cordis';

const setup = (ctx: Context) => {
  const apply = (theme: string) => {
    document.documentElement.dataset.theme = theme;
  };
  type ThemeConfig = { appearance: string };
  apply((ctx.fiber.effectiveConfig as ThemeConfig).appearance);
  ctx.on('internal/update', ({ appearance }: ThemeConfig) => apply(appearance));
  const configuration = browserPluginSettings(ctx);
  ctx.inject(['miniSettingsRegistry'], (settings) => {
    settings.miniSettingsRegistry.register(
      browserPluginId(ctx),
      {
        id: 'theme',
        sectionId: 'general',
        order: -10,
        View(context) {
          return (
            <SettingsSelect
              context={context}
              field="appearance"
              label="Theme"
              options={[
                { label: 'System', value: 'system' },
                { label: 'Light', value: 'light' },
                { label: 'Dark', value: 'dark' },
              ]}
            />
          );
        },
      },
      configuration,
    );
  });
  return () => {
    delete document.documentElement.dataset.theme;
  };
};

export default { inject: [], provide: [], apply: setup };
