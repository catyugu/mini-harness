import type { Context } from '@catyugu/mini-harness/cordis';
import { clientConfig, SettingsFormModel, settingsNumberField } from '@mini-harness/ui-runtime/config';
import { ConfigField, SettingsForm } from '@mini-harness/ui-primitives';
import { ConfigSchema } from '@mini-harness/agent/config';
import { turnLimit } from '@mini-harness/agent/limits';
import { en, zh } from './locale.ts';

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
            onDiscard={actions.discard}
            formatError={formatError}
            labels={{ save: t('saveConfiguration'), saved: t('saved'), restore: t('restore') }}
          >
            <ConfigField
              label={t('maxTurns')}
              name="maxTurns"
              type="number"
              min={turnLimit.minimum}
              max={turnLimit.maximum}
              value={field.text}
              overridden={field.overridden}
              invalid={field.invalid}
              resetLabel={t('restore')}
              onReset={() => actions.resetField('maxTurns')}
              onChange={(value) => actions.edit('maxTurns', value)}
            />
          </SettingsForm>
        );
      },
    ),
  );
}
export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: registerConfiguration };
