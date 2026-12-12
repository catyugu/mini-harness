import type { Context } from 'mini-harness/cordis';
import { clientConfig, SettingsFormModel } from '@mini-harness/ui-runtime/config';
import { SettingsForm } from '@mini-harness/ui-primitives';
import { ConfigSchema } from '@mini-harness/context-management/config';
import { ratioIssue } from '@mini-harness/context-management/state';
import { contextFields, contextValues, ContextFields } from './form.tsx';
import { en, zh } from './locale.ts';

function setup(ctx: Context) {
  ctx.locale.register('context-settings', { en, zh });
  const configuration = clientConfig(ctx, ConfigSchema);
  const form = new SettingsFormModel(configuration, contextFields, ctx.fiber.signal);
  ctx.miniSlots.inject('settings.section', () =>
    ctx.miniSlots.register(
      {
        name: 'settings.section',
        id: 'context',
        order: 40,
        label: { en: 'Context', zh: '上下文' },
        metadata: { icon: 'file-text' },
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
