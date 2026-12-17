import type { Context } from '@mini-harness/cordis';
import { ConfigField } from '@mini-harness/ui-primitives';
import {
  clientConfig,
  SettingsFormModel,
  settingsNumberField,
  settingsTextField,
} from '@mini-harness/plugin-configuration/client';
import { ConfigSchema, approvalTimeout } from '@mini-harness/approval';
import { en, zh } from './locale.ts';
import { approvalModeLabels } from '@mini-harness/approval/client';

function setup(ctx: Context) {
  ctx.locale.register('approval-settings', { en, zh });
  const configuration = clientConfig(ctx, ConfigSchema);
  const form = new SettingsFormModel(
    configuration,
    [settingsTextField('defaultMode'), settingsNumberField('timeoutMs')],
    ctx.fiber.signal,
  );
  ctx.miniSlots.inject('terminal.approval', () =>
    ctx.miniSlots.register(
      {
        name: 'terminal.approval',
        locale: 'approval-settings',
        store: form,
      },
      function ApprovalConfiguration({ useStore, actions, t, text, renderForm }) {
        const state = useStore((value) => value);
        return renderForm({
          state,
          onSave: actions.save,
          onRestore: actions.restore,
          onDiscard: actions.discard,
          children: (
            <>
              <ConfigField
                label={t('defaultMode')}
                name="defaultMode"
                value={state.fields.defaultMode.text}
                onChange={(value) => actions.edit('defaultMode', value)}
                choices={[
                  { value: 'standard', label: text(approvalModeLabels.standard) },
                  { value: 'automatic', label: text(approvalModeLabels.automatic) },
                ]}
              />
              <ConfigField
                label={t('timeout')}
                name="approvalTimeoutMs"
                type="number"
                min={approvalTimeout.minimum}
                max={approvalTimeout.maximum}
                value={state.fields.timeoutMs.text}
                invalid={state.fields.timeoutMs.invalid}
                onChange={(value) => actions.edit('timeoutMs', value)}
              />
            </>
          ),
        });
      },
    ),
  );
}
export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: setup };
