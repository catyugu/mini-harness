import type { Context } from '@mini-harness/cordis';
import { clientConfig, SettingsFormModel, settingsNumberField } from '@mini-harness/config-editor/client';
import { ConfigField, numberFieldProps, SettingsForm } from '@mini-harness/ui-primitives';
import { ConfigSchema, turnLimit } from './config.ts';
import { en, zh } from './browser/locale.ts';

function registerConfiguration(ctx: Context) {
  ctx.locale.register('agent', { en, zh });
  const configuration = clientConfig(ctx, ConfigSchema);
  const form = new SettingsFormModel(configuration, [settingsNumberField('maxTurns')], ctx.fiber.signal);
  ctx.miniSlots.inject('settings.plugin', () =>
    ctx.miniSlots.register(
      {
        name: 'settings.plugin',
        key: configuration.id,
        locale: 'agent',
        store: form,
      },
      function AgentConfiguration({ useStore, actions, t, formatError }) {
        const state = useStore((value) => value);
        const field = state.fields.maxTurns;
        return (
          <SettingsForm
            state={state}
            onSave={actions.save}
            onRestore={actions.restore}
            formatError={formatError}
            labels={{ save: t('saveConfiguration'), saved: t('saved'), restore: t('restore') }}
          >
            <ConfigField
              label={t('maxTurns')}
              {...numberFieldProps('maxTurns', turnLimit, field, actions.edit)}
              overridden={field.overridden}
              resetLabel={t('restore')}
              onReset={() => actions.resetField('maxTurns')}
            />
          </SettingsForm>
        );
      },
    ),
  );
}

export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: registerConfiguration };
