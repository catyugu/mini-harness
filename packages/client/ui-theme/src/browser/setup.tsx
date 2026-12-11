import './style.css';
import './foundation.css';
import { SelectField } from '@mini-harness/ui-components';
import { clientConfig } from '@mini-harness/ui-runtime/config';
import { ConfigSchema } from '../shared/config.ts';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import type { Context } from 'mini-harness/cordis';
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
  const View = ctx.miniSlots.bind(
    (_owner: Observable<SlotViewProps>) => ({
      hooks: { config: configuration },
      save: (appearance: 'system' | 'light' | 'dark', version: string) =>
        configuration.save({ appearance }, version),
    }),
    function Theme({ signal, useConfig, save, t, formatError }) {
      const state = useConfig((value) => value);
      return (
        <SelectField
          formatError={formatError}
          signal={signal}
          name="appearance"
          value={state.config.appearance}
          save={(appearance) => save(appearance, state.version)}
          label={t('theme')}
          options={[
            { label: t('system'), value: 'system' },
            { label: t('light'), value: 'light' },
            { label: t('dark'), value: 'dark' },
          ]}
          disabled={!state.editable}
          reason={state.reason}
        />
      );
    },
    'theme',
  );
  ctx.miniSlots.register('settings.general.group.display.item', View, { id: configuration.id, order: -10 });
}
export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: setup };
