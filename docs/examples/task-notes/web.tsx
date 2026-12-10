import type { Context } from 'mini-harness/cordis';
import type {} from 'mini-harness/locale';
import type {} from 'mini-harness/ui-settings';
import type {} from 'mini-harness/conversation/tool-presentation';
import type { RecordViewProps } from 'mini-harness/conversation/history';
import type { SlotViewProps, SnapshotSelector, PropsLocale } from 'mini-harness/ui-slots';
import { browserPluginId, clientConfig, type ConfigSnapshotView } from 'mini-harness/ui-runtime/config';
import { ConfigurationForm } from 'mini-harness/ui-components';
import { toolRecordOwner } from 'mini-harness/conversation-execution/tool-record';
import { ConfigSchema } from './shared.ts';
declare module 'mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'example-notes': 'saved' | 'label';
  }
}
export const inject = ['miniSlots', 'miniSettings', 'miniToolPresentation', 'locale'];
export function apply(ctx: Context) {
  const id = browserPluginId(ctx);
  ctx.locale.register('example-notes', {
    en: { saved: 'Saved to task notes', label: 'Task note label' },
    zh: { saved: '已保存到任务笔记', label: '任务笔记标签' },
  });
  ctx.miniSlots.register(
    'conversation.record',
    function Note({ record }: RecordViewProps) {
      return (
        <p role="status">
          {record.title}: {String(record.content ?? '')}
        </p>
      );
    },
    { key: id + ':note' },
  );
  const text = ctx.locale.bind('example-notes');
  ctx.miniSlots.register(
    'conversation.record',
    ctx.miniToolPresentation.renderer({
      output: ({ state }) => (state === 'finished' ? <p role="status">{text('saved')}</p> : undefined),
    }),
    { key: toolRecordOwner + ':save_task_note' },
  );
  const form = clientConfig(ctx, ConfigSchema);
  ctx.miniSettings.registerSection({ id: 'task-notes', title: { en: 'Task notes', zh: '任务笔记' } });
  ctx.miniSlots.register(
    'settings.section.task-notes',
    ctx.miniSlots.bind(
      (_: SlotViewProps) => ({
        hooks: { config: form },
        save: (data: FormData, version: string) => form.save({ label: String(data.get('label')) }, version),
        restore: form.restore,
      }),
      Configuration,
      'example-notes',
    ),
    { key: id },
  );
}
function Configuration({
  useConfig,
  save,
  restore,
  signal,
  t,
  formatError,
}: SlotViewProps &
  PropsLocale<'example-notes'> & {
    useConfig: SnapshotSelector<ConfigSnapshotView<{ label: string }>>;
    save(data: FormData, version: string): Promise<ConfigSnapshotView<{ label: string }>>;
    restore(version: string): Promise<ConfigSnapshotView<{ label: string }>>;
  }) {
  const state = useConfig((value) => value);
  return (
    <ConfigurationForm
      snapshot={state}
      formatError={formatError}
      signal={signal}
      save={save}
      restore={restore}
      disabled={!state.editable}
      reason={state.reason}
      labels={{ save: t('apply'), saved: t('saved'), restore: t('restore') }}
    >
      {(config) => (
        <label className="ui-field">
          <span>{t('label')}</span>
          <input name="label" defaultValue={config.label} />
        </label>
      )}
    </ConfigurationForm>
  );
}
