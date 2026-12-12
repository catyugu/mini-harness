import type { Context } from 'mini-harness/cordis';
import { ConfigurationForm, DraftChoiceField } from '@mini-harness/ui-primitives';
import { clientConfig } from '@mini-harness/ui-runtime/config';
import { ConfigSchema } from '@mini-harness/approval/config';
import { approvalTimeout } from '@mini-harness/approval/shared';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';

function setup(ctx: Context) {
  ctx.locale.register('approval-settings', { en, zh });
  const configuration = clientConfig(ctx, ConfigSchema);
  const View = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({
      hooks: { config: configuration },
      save: configuration.save,
      restore: configuration.restore,
    }),
    function ApprovalConfiguration({ signal, useConfig, save, restore, t, formatError }) {
      const state = useConfig((value) => value);
      return (
        <ConfigurationForm
          formatError={formatError}
          snapshot={state}
          signal={signal}
          disabled={!state.editable}
          reason={state.reason}
          restore={restore}
          labels={{ save: t('saveConfiguration'), saved: t('saved'), restore: t('restore') }}
          save={(data, version) =>
            save(
              {
                defaultMode: data.get('defaultMode') === 'automatic' ? 'automatic' : 'standard',
                timeoutMs: Number(data.get('timeoutMs')),
              },
              version,
            )
          }
        >
          {(config) => (
            <>
              <DraftChoiceField
                signal={signal}
                name="defaultMode"
                label={t('defaultMode')}
                defaultValue={config.defaultMode}
                choices={[
                  { value: 'standard', label: t('standard') },
                  { value: 'automatic', label: t('automatic') },
                ]}
              />
              <label className="ui-field">
                <span>{t('timeout')}</span>
                <input
                  type="number"
                  name="timeoutMs"
                  required
                  min={approvalTimeout.minimum}
                  max={approvalTimeout.maximum}
                  defaultValue={config.timeoutMs}
                />
              </label>
            </>
          )}
        </ConfigurationForm>
      );
    },
    'approval-settings',
  );
  ctx.miniSlots.register('settings.plugin', View, { key: configuration.id });
}
export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: setup };
