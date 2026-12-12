import './style.css';
import './foundation.css';
import { Icon } from '@mini-harness/ui-primitives';
import { useEffect } from 'react';
import css from './settings.module.css';
import { clientConfig, SettingsFormModel, settingsTextField } from '@mini-harness/ui-runtime/config';
import { ConfigSchema } from '../shared/config.ts';
import type { Context } from '@catyugu/mini-harness/cordis';
import { en, zh } from './locale.ts';

function setup(ctx: Context) {
  ctx.locale.register('theme', { en, zh });
  const configuration = clientConfig(ctx, ConfigSchema);
  const sync = () => {
    document.documentElement.dataset.theme = configuration.getSnapshot().config.appearance;
  };
  sync();
  ctx.effect(() => configuration.subscribe(sync));
  ctx.effect(() => () => {
    delete document.documentElement.dataset.theme;
  });

  const form = new SettingsFormModel(configuration, [settingsTextField('appearance')], ctx.fiber.signal);
  ctx.miniSlots.inject('settings.general.item', () =>
    ctx.miniSlots.register(
      {
        name: 'settings.general.item',
        id: configuration.id,
        order: -10,
        locale: 'theme',
        store: form,
      },
      function Theme({ useStore, actions, t, formatError }) {
        const state = useStore((value) => value);
        useEffect(() => actions.discard, [actions]);
        return (
          <fieldset
            className={css.appearance!}
            disabled={!state.writable || state.saving}
            aria-busy={state.saving || undefined}
          >
            <legend>{t('theme')}</legend>
            <div className={css.choices!}>
              {(['light', 'dark', 'system'] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={state.fields.appearance.text === id}
                  onClick={() => {
                    actions.edit('appearance', id);
                    void actions.save();
                  }}
                >
                  <Icon name={id} weight="medium" />
                  {t(id)}
                </button>
              ))}
            </div>
            {state.reason ? <p className={css.notice!}>{formatError(state.reason)}</p> : null}
            {state.error ? (
              <p className={css.error!} role="alert">
                {formatError(state.error)}
              </p>
            ) : null}
          </fieldset>
        );
      },
    ),
  );
}
export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: setup };
