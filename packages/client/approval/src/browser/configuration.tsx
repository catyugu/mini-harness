import type { Context } from '@catyugu/mini-harness/cordis';
import { ConfigField, SettingsForm } from '@mini-harness/ui-primitives';
import {
  clientConfig,
  SettingsFormModel,
  settingsNumberField,
  settingsTextField,
} from '@mini-harness/ui-runtime/config';
import { ConfigSchema } from '@mini-harness/approval/config';
import { approvalTimeout } from '@mini-harness/approval/shared';
import { en, zh } from './locale.ts';

function setup(ctx: Context) {
  ctx.locale.register('approval-settings', { en, zh });
  const configuration = clientConfig(ctx, ConfigSchema);
  const form = new SettingsFormModel(
    configuration,
    [settingsTextField('defaultMode'), settingsNumberField('timeoutMs')],
    ctx.fiber.signal,
  );
  ctx.miniSlots.inject('settings.plugin', () =>
    ctx.miniSlots.register(
      {
        name: 'settings.plugin',
        key: configuration.id,
        locale: 'approval-settings',
        store: form,
      },
      function ApprovalConfiguration({ useStore, actions, t, formatError }) {
        const state = useStore((value) => value);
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
              label={t('defaultMode')}
              name="defaultMode"
              value={state.fields.defaultMode.text}
              overridden={state.fields.defaultMode.overridden}
              resetLabel={t('restore')}
              onReset={() => actions.resetField('defaultMode')}
              onChange={(value) => actions.edit('defaultMode', value)}
              choices={[
                { value: 'standard', label: t('standard') },
                { value: 'automatic', label: t('automatic') },
              ]}
            />
            <ConfigField
              label={t('timeout')}
              name="timeoutMs"
              type="number"
              min={approvalTimeout.minimum}
              max={approvalTimeout.maximum}
              value={state.fields.timeoutMs.text}
              overridden={state.fields.timeoutMs.overridden}
              invalid={state.fields.timeoutMs.invalid}
              resetLabel={t('restore')}
              onReset={() => actions.resetField('timeoutMs')}
              onChange={(value) => actions.edit('timeoutMs', value)}
            />
          </SettingsForm>
        );
      },
    ),
  );
}
export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: setup };
