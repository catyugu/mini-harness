import type { Context } from '@catyugu/mini-harness/cordis';
import type { LocaleService } from '@catyugu/mini-harness/client-locale';
import { settingsSection } from '@catyugu/mini-harness/settings/client';
import { ToolCard, toolView } from '@catyugu/mini-harness/tool-presentation/frontend/browser';
import {
  browserPluginId,
  clientConfig,
  SettingsFormModel,
  settingsTextField,
} from '@catyugu/mini-harness/plugin-configuration/client';
import { ConfigField, SettingsForm } from '@catyugu/mini-harness/ui-primitives';
import { en, zh } from './locale.ts';
import { ConfigSchema } from './shared.ts';

declare module '@catyugu/mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'example-notes': keyof typeof en;
  }
}
export const inject = ['miniSlots', 'miniConfig', 'locale'];
export function apply(ctx: Context) {
  const id = browserPluginId(ctx);
  const locale: LocaleService = ctx.locale;
  locale.register('example-notes', { en, zh });
  ctx.miniSlots.inject('conversation.record', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.record',
        key: id + ':note',
      },
      function Note({ record }) {
        return (
          <p role="status">
            {record.title}: {String(record.content ?? '')}
          </p>
        );
      },
    ),
  );
  ctx.miniSlots.inject('conversation.tool-view', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.tool-view',
        key: 'save_task_note',
        locale: 'example-notes',
      },
      function ToolNote(props) {
        const tool = toolView(props);
        return (
          <ToolCard {...props}>
            {tool.state === 'finished' ? <p role="status">{props.t('saved')}</p> : undefined}
          </ToolCard>
        );
      },
    ),
  );
  const configuration = clientConfig(ctx, ConfigSchema);
  const form = new SettingsFormModel(configuration, [settingsTextField('label')], ctx.fiber.signal);
  ctx.miniSlots.inject(settingsSection, () =>
    ctx.miniSlots.register(
      {
        name: settingsSection,
        id,
        label: { en: 'Task notes', zh: '任务笔记' },
        store: form,
        locale: 'example-notes',
      },
      function Configuration({ useStore, actions, t, formatError }) {
        const state = useStore((value) => value);
        const field = state.fields.label;
        return (
          <SettingsForm
            state={state}
            onSave={actions.save}
            onRestore={actions.restore}
            onDiscard={actions.discard}
            formatError={formatError}
            labels={{ save: t('apply'), saved: t('saved'), restore: t('restore') }}
          >
            <ConfigField
              label={t('label')}
              name="label"
              value={field.text}
              invalid={field.invalid}
              overridden={field.overridden}
              resetLabel={t('restore')}
              onChange={(text) => actions.edit('label', text)}
              onReset={() => actions.resetField('label')}
            />
          </SettingsForm>
        );
      },
    ),
  );
}
