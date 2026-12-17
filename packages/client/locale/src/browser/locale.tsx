import { Service, type Context } from '@mini-harness/cordis';
import {
  browserPluginId,
  clientConfig,
  SettingsFormModel,
  settingsTextField,
} from '@mini-harness/ui-runtime';
import { LocaleConfigSchema } from '@mini-harness/settings';
import { Button, Icon, Menu } from '@mini-harness/ui-primitives';
import { useEffect, useState } from 'react';
import css from './settings.module.css';
import { LocaleRuntime } from './runtime.ts';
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
        const [open, setOpen] = useState(false);
        useEffect(() => actions.discard, [actions]);
        const options = [
          { id: 'en', label: 'English' },
          { id: 'zh', label: '中文' },
        ];
        const selected = state.fields.preference.text || active;
        const label = t('language');
        const caption = options.find(({ id }) => id === selected)!.label;
        return (
          <div className={css.field!} aria-busy={state.saving || undefined}>
            <strong className={css.label!}>{label}</strong>
            <Menu
              open={open}
              onClose={() => setOpen(false)}
              role="listbox"
              label={label}
              autoFocus
              items={options}
              selectedId={selected}
              onSelect={(value) => {
                actions.edit('preference', value);
                void actions.save();
              }}
              anchor={
                <Button
                  variant="outline"
                  disabled={!state.writable || state.saving}
                  aria-label={label + ': ' + caption}
                  aria-haspopup="listbox"
                  aria-expanded={open}
                  onClick={() => setOpen(!open)}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                      event.preventDefault();
                      setOpen(true);
                    }
                  }}
                >
                  {caption}
                  <Icon name="chevron" />
                </Button>
              }
            />
            {state.reason ? <p className={css.notice!}>{formatError(state.reason)}</p> : null}
            {state.error ? (
              <p className={css.error!} role="alert">
                {formatError(state.error)}
              </p>
            ) : null}
          </div>
        );
      },
    ),
  );
}
export default { inject: ['miniSlots', 'miniConfig'], provide: ['locale'], apply: setup };
