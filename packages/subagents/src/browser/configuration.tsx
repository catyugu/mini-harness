import css from './style.module.css';
import type { ModelChoice } from '@mini-harness/llm';
import type { Context } from '@mini-harness/cordis';
import {
  clientConfig,
  SettingsFormModel,
  settingsNumberField,
} from '@mini-harness/plugin-configuration/client';
import { ConfigField, SettingsForm, Switch } from '@mini-harness/ui-primitives';
import { childLimits, ConfigSchema } from '../shared.ts';

export function registerConfiguration(ctx: Context) {
  const configuration = clientConfig(ctx, ConfigSchema);
  const form = new SettingsFormModel(
    configuration,
    [
      settingsNumberField('maxDepth'),
      settingsNumberField('maxParallel'),
      {
        field: 'allowModelSelection',
        format: (value) => String(value ?? false),
        parse: (text) => ({ kind: 'set', value: text === 'true' }),
      },
      {
        field: 'allowedModels',
        format: (value) => JSON.stringify(value ?? []),
        parse: (text) => ({ kind: 'set', value: JSON.parse(text) }),
      },
    ],
    ctx.fiber.signal,
  );
  ctx.miniSlots.inject('settings.plugin', () =>
    ctx.miniSlots.register(
      {
        name: 'settings.plugin',
        key: configuration.id,
        locale: 'subagents',
        store: form,
        inject: () => ({ hooks: { models: ctx.miniModels } }),
      },
      function SubagentConfiguration({ useStore, useModels, actions, t, formatError }) {
        const state = useStore((value) => value);
        const models = useModels((value) => value);
        const enabled = state.fields.allowModelSelection.text === 'true';
        const selected: ModelChoice[] = JSON.parse(state.fields.allowedModels.text);
        const groups = new Map<string, (typeof models.models)[number][]>();
        if (enabled)
          for (const model of models.models) {
            if (!model.configured) continue;
            const group = groups.get(model.provider);
            if (group) group.push(model);
            else groups.set(model.provider, [model]);
          }
        const limits = [
          ['maxDepth', childLimits.maxDepth],
          ['maxParallel', childLimits.maxParallel],
        ] as const;
        return (
          <SettingsForm
            state={state}
            onSave={actions.save}
            onRestore={actions.restore}
            onDiscard={actions.discard}
            formatError={formatError}
            labels={{ save: t('saveConfiguration'), saved: t('saved'), restore: t('restore') }}
          >
            <section className={css['config-section']!}>
              <h3>{t('runLimits')}</h3>
              <div className={css.limits}>
                {limits.map(([id, { minimum, maximum }]) => (
                  <ConfigField
                    key={id}
                    label={t(id)}
                    name={id}
                    type="number"
                    min={minimum}
                    max={maximum}
                    value={state.fields[id].text}
                    overridden={state.fields[id].overridden}
                    invalid={state.fields[id].invalid}
                    resetLabel={t('restore')}
                    onReset={() => actions.resetField(id)}
                    onChange={(value) => actions.edit(id, value)}
                  />
                ))}
              </div>
            </section>
            <section className={css['config-section']!}>
              <h3>{t('modelSelection')}</h3>
              <div className={css.toggle}>
                <span>{t('allowModelSelection')}</span>
                <Switch
                  label={t('allowModelSelection')}
                  checked={enabled}
                  onChange={(value) => actions.edit('allowModelSelection', String(value))}
                />
              </div>
              <span className={css.hint}>{t(enabled ? 'selectionHint' : 'inheritHint')}</span>
              {enabled && (
                <fieldset className={css.models}>
                  <legend>{t('allowedModels')}</legend>
                  {!groups.size && t('emptyModels')}
                  {Array.from(groups, ([provider, group]) => (
                    <div key={provider}>
                      <strong>{group[0]!.providerName ?? provider}</strong>
                      {group.map(({ id, name }) => {
                        const matches = (choice: ModelChoice) =>
                          choice.provider === provider && choice.id === id;
                        return (
                          <label key={id}>
                            <input
                              type="checkbox"
                              checked={selected.some(matches)}
                              onChange={(event) =>
                                actions.edit(
                                  'allowedModels',
                                  JSON.stringify(
                                    event.currentTarget.checked
                                      ? [...selected, { provider, id }]
                                      : selected.filter((choice) => !matches(choice)),
                                  ),
                                )
                              }
                            />
                            <span>
                              {name}
                              <small>
                                {provider}/{id}
                              </small>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  ))}
                </fieldset>
              )}
            </section>
          </SettingsForm>
        );
      },
    ),
  );
}
