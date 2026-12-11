import type { Context } from 'mini-harness/cordis';
import { ConfigurationForm, Field, Select } from '@mini-harness/ui-components';
import { clientConfig } from '@mini-harness/ui-runtime/config';
import { ConfigSchema } from '@mini-harness/approval/config';
import { approvalTimeout } from '@mini-harness/approval/shared';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';

function setup(ctx: Context) {
  ctx.locale.register('approval-settings', { en, zh });
  const configuration = clientConfig(ctx, ConfigSchema);
  const View = ctx.miniSlots.bind(
    (_owner: Observable<SlotViewProps>) => ({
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
              <Field label={t('defaultMode')}>
                <Select
                  signal={signal}
                  label={t('defaultMode')}
                  name="defaultMode"
                  defaultValue={config.defaultMode}
                  options={(['standard', 'automatic'] as const).map((value) => ({ value, label: t(value) }))}
                />
              </Field>
              <Field label={t('timeout')}>
                <input
                  type="number"
                  name="timeoutMs"
                  required
                  min={approvalTimeout.minimum}
                  max={approvalTimeout.maximum}
                  defaultValue={config.timeoutMs}
                />
              </Field>
            </>
          )}
        </ConfigurationForm>
      );
    },
    'approval-settings',
  );
  ctx.miniSlots.register('plugins.row.config', View, { key: configuration.id });
}
export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: setup };
