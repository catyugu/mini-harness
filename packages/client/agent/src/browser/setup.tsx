import './style.css';
import type { Context } from 'mini-harness/cordis';
import { clientConfig } from '@mini-harness/ui-runtime/config';
import { ConfigurationForm, Field } from '@mini-harness/ui-components';
import { ConfigSchema } from '@mini-harness/agent/config';
import { turnLimit } from '@mini-harness/agent/limits';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';

function registerConfiguration(ctx: Context) {
  ctx.locale.register('agent', { en, zh });
  const config = clientConfig(ctx, ConfigSchema);
  const View = ctx.miniSlots.bind(
    (_owner: Observable<SlotViewProps<'root'>>) => ({
      hooks: { config },
      save: config.save,
      restore: config.restore,
    }),
    function AgentConfiguration({ signal, useConfig, save, restore, t, formatError }) {
      const snapshot = useConfig((value) => value);
      return (
        <ConfigurationForm
          formatError={formatError}
          snapshot={snapshot}
          className="agent-config"
          signal={signal}
          disabled={!snapshot.editable}
          reason={snapshot.reason}
          restore={restore}
          labels={{ save: t('saveConfiguration'), saved: t('saved'), restore: t('restore') }}
          save={(data, version) => save({ maxTurns: Number(data.get('maxTurns')) }, version)}
        >
          {(config) => (
            <>
              <Field label={t('maxTurns')}>
                <input
                  name="maxTurns"
                  type="number"
                  required
                  min={turnLimit.minimum}
                  max={turnLimit.maximum}
                  defaultValue={config.maxTurns}
                />
              </Field>
            </>
          )}
        </ConfigurationForm>
      );
    },
    'agent',
  );
  ctx.miniSlots.register('plugins.row.config', View, { key: config.id });
}
export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: registerConfiguration };
