import css from './style.module.css';
import type { Context } from '@catyugu/mini-harness/cordis';
import { clientConfig, SettingsFormModel, settingsNumberField } from '@mini-harness/ui-runtime/config';
import { ConfigField, SettingsForm } from '@mini-harness/ui-primitives';
import { childLimits } from '@mini-harness/subagents/limits';
import { ConfigSchema } from '@mini-harness/subagents/config';

export function registerConfiguration(ctx: Context) {
  const configuration = clientConfig(ctx, ConfigSchema);
  const form = new SettingsFormModel(
    configuration,
    [
      settingsNumberField('maxDepth'),
      settingsNumberField('maxParallel'),
      {
        field: 'model',
        format: (value) => JSON.stringify(value ?? null),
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
        const selected = state.fields.model.text;
        const choices = [
          { value: 'null', label: t('inheritModel') },
          ...models.models.map((model) => ({
            value: JSON.stringify({ provider: model.provider, id: model.id }),
            label:
              (models.providers.find((provider) => provider.id === model.provider)?.name ?? model.provider) +
              ' / ' +
              model.name,
          })),
        ];
        if (!choices.some(({ value }) => value === selected)) {
          const model = JSON.parse(selected) as NonNullable<
            ReturnType<typeof configuration.getSnapshot>['config']['model']
          >;
          choices.push({ value: selected, label: model.provider + ' / ' + model.id });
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
            </section>
            <section className={css['config-section']!}>
              <h3>{t('modelSelection')}</h3>
              <ConfigField
                label={t('childModel')}
                value={selected}
                choices={choices}
                overridden={state.fields.model.overridden}
                resetLabel={t('restore')}
                onReset={() => actions.resetField('model')}
                onChange={(value) => actions.edit('model', value)}
              />
            </section>
          </SettingsForm>
        );
      },
    ),
  );
}
