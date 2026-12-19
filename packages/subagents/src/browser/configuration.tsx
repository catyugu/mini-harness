import { useMemo } from 'react';
import css from './style.module.css';
import type { ModelChoice } from '@mini-harness/llm';
import type { Context } from '@mini-harness/cordis';
import { clientConfig, SettingsFormModel, settingsNumberField } from '@mini-harness/config-editor/client';
import { ConfigField, numberFieldProps, SettingsForm, Switch } from '@mini-harness/ui-primitives';
import { childLimits, ConfigSchema, modelChoiceKey } from '../shared.ts';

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
        const text = state.fields.allowedModels.text;
        const selected = useMemo(
          () =>
            new Map((JSON.parse(text) as ModelChoice[]).map((choice) => [modelChoiceKey(choice), choice])),
          [text],
        );
        const groups = new Map<string, (typeof models.models)[number][]>();
        if (enabled)
          for (const model of models.models) {
            if (!model.configured) continue;
            const group = groups.get(model.provider);
            if (group) group.push(model);
            else groups.set(model.provider, [model]);
          }
        return (
          <SettingsForm
            state={state}
            onSave={actions.save}
            onRestore={actions.restore}
            formatError={formatError}
            labels={{ save: t('saveConfiguration'), saved: t('saved'), restore: t('restore') }}
          >
            <section className={css['config-section']!}>
              <h3>{t('runLimits')}</h3>
              <div className={css.limits}>
                {(['maxDepth', 'maxParallel'] as const).map((id) => (
                  <ConfigField
                    key={id}
                    label={t(id)}
                    {...numberFieldProps(id, childLimits[id], state.fields[id], actions.edit)}
                    overridden={state.fields[id].overridden}
                    resetLabel={t('restore')}
                    onReset={() => actions.resetField(id)}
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
                        const key = modelChoiceKey({ provider, id });
                        return (
                          <label key={id}>
                            <input
                              type="checkbox"
                              checked={selected.has(key)}
                              onChange={(event) => {
                                const next = new Map(selected);
                                if (event.currentTarget.checked) next.set(key, { provider, id });
                                else next.delete(key);
                                actions.edit('allowedModels', JSON.stringify([...next.values()]));
                              }}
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
