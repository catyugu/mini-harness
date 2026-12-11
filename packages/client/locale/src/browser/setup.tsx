import { Service, type Context } from 'mini-harness/cordis';
import { clientConfig } from '@mini-harness/ui-runtime/config';
import { LocaleConfigSchema } from '@mini-harness/settings/config';
import { SelectField } from '@mini-harness/ui-components';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { LocaleRuntime } from './runtime.ts';
import { en, zh } from '@mini-harness/ui-slots/browser/common';

function setup(ctx: Context) {
  const configuration = clientConfig(ctx, LocaleConfigSchema, 'locale', 'home');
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
  const Language = ctx.miniSlots.bind(
    (_owner: Observable<SlotViewProps>) => ({
      hooks: { locale, config: configuration },
      select: (value: 'en' | 'zh') => locale.setLocale(value),
    }),
    function Language({ signal, useLocale, useConfig, select, t, formatError }) {
      const active = useLocale((value) => value.active);
      const writable = useConfig((value) => value);
      return (
        <SelectField
          formatError={formatError}
          signal={signal}
          name="language"
          value={active}
          save={select}
          label={t('language')}
          options={[
            { value: 'en', label: 'English' },
            { value: 'zh', label: '中文' },
          ]}
          disabled={!writable.editable}
          reason={writable.reason}
        />
      );
    },
    'common',
  );
  ctx.miniSlots.register('settings.general.group.display.item', Language, { id: 'locale', order: -20 });
}
export default { inject: ['miniSlots', 'miniConfig'], provide: ['locale'], apply: setup };
