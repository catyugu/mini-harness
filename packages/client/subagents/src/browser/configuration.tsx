import { useState } from 'react';
import { Slot } from '@mini-harness/ui-renderer/browser/slot';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import type { Context } from 'mini-harness/cordis';
import { clientConfig } from '@mini-harness/ui-runtime/config';
import { ConfigurationForm } from '@mini-harness/ui-components';
import { childLimits } from '@mini-harness/subagents/limits';
import { ConfigSchema } from '@mini-harness/subagents/config';

export function registerConfiguration(ctx: Context) {
  const configuration = clientConfig(ctx, ConfigSchema);
  const picker = ctx.miniSlots.outlet('models.picker');
  const View = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({
      hooks: { config: configuration },
      picker,
      save: configuration.save,
      restore: configuration.restore,
    }),
    function SubagentConfiguration({ signal, useConfig, picker, save, restore, t, formatError }) {
      const state = useConfig((value) => value);
      const [choice, select] = useState(state.config.model);
      const limits = [
        ['maxDepth', childLimits.maxDepth],
        ['maxParallel', childLimits.maxParallel],
      ] as const;
      return (
        <ConfigurationForm
          formatError={formatError}
          snapshot={state}
          accepted={(config) => select(config.model)}
          className="subagent-config"
          signal={signal}
          disabled={!state.editable}
          reason={state.reason}
          restore={restore}
          labels={{ save: t('saveConfiguration'), saved: t('saved'), restore: t('restore') }}
          save={(data, version) =>
            save(
              {
                maxDepth: Number(data.get('maxDepth')),
                maxParallel: Number(data.get('maxParallel')),
                model: choice,
              },
              version,
            )
          }
        >
          {(config) => (
            <>
              <section className="ui-section">
                <h3>{t('runLimits')}</h3>
                {limits.map(([id, { minimum, maximum }]) => (
                  <label key={id} className="ui-field">
                    <span>{t(id)}</span>
                    <input
                      type="number"
                      name={id}
                      min={minimum}
                      max={maximum}
                      required
                      defaultValue={config[id]}
                    />
                  </label>
                ))}
              </section>
              <section className="ui-section">
                <h3>{t('modelSelection')}</h3>
                <div className="ui-field">
                  <span>{t('childModel')}</span>
                  <Slot
                    outlet={picker}
                    signal={signal}
                    owner={{
                      choice,
                      select,
                      clear: () => select(null),
                      label: t('childModel'),
                      emptyLabel: t('inheritModel'),
                    }}
                  />
                </div>
              </section>
            </>
          )}
        </ConfigurationForm>
      );
    },
    'subagents',
  );
  ctx.miniSlots.register('settings.plugin', View, { key: configuration.id, children: ['models.picker'] });
}
