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
    settings.effect(() =>
      settings.miniSettingsRegistry.register(
        browserPluginId(ctx),
        {
          id: 'theme',
          sectionId: 'general',
          order: -10,
          render({ bind }) {
            const content = document.createElement('label');
            content.className = 'ui-field ui-field-wide';
            const title = document.createElement('strong');
            title.textContent = 'Theme';
            const theme = document.createElement('select');
            theme.name = 'appearance';
            theme.add(new Option('System', 'system'));
            theme.add(new Option('Light', 'light'));
            theme.add(new Option('Dark', 'dark'));
            content.append(
              title,
              theme,
              bind<string>(theme, 'appearance', {
                read: (value) => {
                  theme.value = value;
                },
                write: () => theme.value,
              }),
            );
            return content;
          },
        },
        configuration,
      ),
    );
  });
  return () => {
    delete document.documentElement.dataset.theme;
  };
};

export default { inject: [], provide: [], apply: setup };
