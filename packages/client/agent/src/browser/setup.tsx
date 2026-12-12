import './style.css';
import type { Context } from 'mini-harness/cordis';
import { clientConfig } from '@mini-harness/ui-runtime/config';
import { ConfigurationForm } from '@mini-harness/ui-primitives';
import { ConfigSchema } from '@mini-harness/agent/config';
import { turnLimit } from '@mini-harness/agent/limits';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';

function registerConfiguration(ctx: Context) {
  ctx.locale.register('agent', { en, zh });
  const config = clientConfig(ctx, ConfigSchema);
  const View = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({ hooks: { config }, save: config.save, restore: config.restore }),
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
              <label className="ui-field">
                <span>{t('maxTurns')}</span>
                <input
                  name="maxTurns"
                  type="number"
                  required
                  min={turnLimit.minimum}
                  max={turnLimit.maximum}
                  defaultValue={config.maxTurns}
                />
              </label>
            </>
          )}
        </ConfigurationForm>
      );
    },
    'agent',
  );
  ctx.miniSlots.register('settings.plugin', View, { key: config.id });
}
export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: registerConfiguration };
