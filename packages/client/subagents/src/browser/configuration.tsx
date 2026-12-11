import { useState } from 'react';
import type { SlotProps } from '@mini-harness/ui-slots/browser/api';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { Context } from 'mini-harness/cordis';
import { clientConfig } from '@mini-harness/ui-runtime/config';
import { ConfigurationForm, Field, PanelHeader } from '@mini-harness/ui-components';
import { childLimits } from '@mini-harness/subagents/limits';
import { ConfigSchema } from '@mini-harness/subagents/config';

export function registerConfiguration(ctx: Context) {
  const configuration = clientConfig(ctx, ConfigSchema);
  const Picker = ctx.miniSlots.factory('models.picker');
  const View = ctx.miniSlots.bind(
    (_owner: Observable<SlotProps<'plugins.row.config'>>) => ({
      hooks: { config: configuration },
      Picker,
      save: configuration.save,
      restore: configuration.restore,
    }),
    function SubagentConfiguration({ signal, scope, useConfig, Picker, save, restore, t, formatError }) {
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
                <PanelHeader title={t('runLimits')} />
                {limits.map(([id, { minimum, maximum }]) => (
                  <Field key={id} label={t(id)}>
                    <input
                      type="number"
                      name={id}
                      min={minimum}
                      max={maximum}
                      required
                      defaultValue={config[id]}
                    />
                  </Field>
                ))}
              </section>
              <section className="ui-section">
                <PanelHeader title={t('modelSelection')} />
                <div className="ui-field">
                  <Picker
                    signal={signal}
                    scope={scope}
                    choice={choice}
                    select={select}
                    clear={() => select(null)}
                    label={t('childModel')}
                    emptyLabel={t('inheritModel')}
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
  ctx.miniSlots.register('plugins.row.config', View, { key: configuration.id });
}
