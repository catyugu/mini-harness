import { Service, type Context } from '@mini-harness/cordis';
import {
  browserPluginId,
  clientConfig,
  SettingsFormModel,
  settingsTextField,
} from '@mini-harness/plugin-configuration/client';
import { LocaleConfigSchema } from '@mini-harness/locale-preference/shared';
import { ChoiceField } from '@mini-harness/ui-primitives';
import { useEffect } from 'react';
import { LocaleRuntime } from './browser/runtime.ts';
import { en, zh } from '@mini-harness/ui-slots';

function setup(ctx: Context) {
  const configuration = clientConfig(ctx, LocaleConfigSchema, browserPluginId(ctx), 'home');
  const locale = Service.track(
    new LocaleRuntime(ctx, async (preference) => {
      await configuration.save({ preference }, configuration.getSnapshot().version);
    }),
  );
  ctx.provide('locale', locale);
  ctx.locale.register('common', { en, zh });
  ctx.miniSlots.installLocale(locale);
  const sync = () => locale.adopt(configuration.getSnapshot().config.preference);
  sync();
  ctx.effect(() => configuration.subscribe(sync));
  void configuration
    .load()
    .then(sync)
    .catch((error: unknown) => ctx.logger.error(error));

  const form = new SettingsFormModel(configuration, [settingsTextField('preference')], ctx.fiber.signal);
  ctx.miniSlots.inject('settings.general.item', () =>
    ctx.miniSlots.register(
      {
        name: 'settings.general.item',
        id: 'locale',
        order: -20,
        locale: 'common',
        inject: () => ({ hooks: { locale } }),
        store: form,
      },
      function Language({ useLocale, useStore, actions, t, formatError }) {
        const active = useLocale((value) => value.active);
        const state = useStore((value) => value);
        useEffect(() => actions.discard, [actions]);
        const options = [
          { id: 'en', label: 'English' },
          { id: 'zh', label: '中文' },
        ];
        const selected = state.fields.preference.text || active;
        const label = t('language');
        return (
          <ChoiceField
            label={label}
            options={options}
            selected={selected}
            state={state}
            formatError={formatError}
            onSelect={(value) => {
              actions.edit('preference', value);
              void actions.save();
            }}
          />
        );
      },
    ),
  );
}
export default { inject: ['miniSlots', 'miniConfig'], provide: ['locale'], apply: setup };
