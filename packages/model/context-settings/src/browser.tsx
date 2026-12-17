import type { Context } from '@mini-harness/cordis';
import { clientConfig, SettingsFormModel } from '@mini-harness/plugin-configuration/client';
import { SettingsForm } from '@mini-harness/ui-primitives';
import { ConfigSchema } from '@mini-harness/context-management';
import { ratioIssue } from '@mini-harness/context-management';
import { contextFields, contextValues, ContextFields } from '@mini-harness/context-controls/frontend/browser';
import { contextControlLabels } from '@mini-harness/context-controls/frontend/browser';
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'context-settings': keyof typeof contextControlLabels.en;
  }
}

function setup(ctx: Context) {
  ctx.locale.register('context-settings', contextControlLabels);
  const configuration = clientConfig(ctx, ConfigSchema);
  const form = new SettingsFormModel(configuration, contextFields, ctx.fiber.signal);
  ctx.miniSlots.inject('settings.plugin', () =>
    ctx.miniSlots.register(
      {
        name: 'settings.plugin',
        key: configuration.id,
        store: form,
        inject: () => ({ hooks: { models: ctx.miniModels } }),
        locale: 'context-settings',
      },
      function ContextConfiguration({ useStore, useModels, actions, t, formatError }) {
        const state = useStore((value) => value);
        const models = useModels((value) => value);
        const invalid = Boolean(ratioIssue(contextValues(state.fields)));
        return (
          <SettingsForm
            state={{ ...state, invalid: state.invalid || invalid }}
            onSave={() => {
              if (!invalid) void actions.save();
            }}
            onRestore={actions.restore}
            onDiscard={actions.discard}
            formatError={formatError}
            labels={{ save: t('apply'), saved: t('saved'), restore: t('restore') }}
          >
            <ContextFields fields={state.fields} edit={actions.edit} models={models} t={t} />
            {invalid && <p role="status">{t('ratioIssue')}</p>}
          </SettingsForm>
        );
      },
    ),
  );
}
export default { inject: ['miniSlots', 'miniModels', 'miniConfig', 'locale'], apply: setup };
