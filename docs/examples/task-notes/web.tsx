import type { Context } from 'mini-harness/cordis';
import type {} from 'mini-harness/locale';
import type {} from 'mini-harness/ui-settings';
import type { ToolViewProps } from 'mini-harness/conversation/tool-view';
import type { Observable } from 'mini-harness/ui-runtime/observable';
import type { RecordViewProps } from 'mini-harness/conversation/history';
import type { SlotViewProps, SnapshotSelector, PropsLocale } from 'mini-harness/ui-slots';
import { browserPluginId, clientConfig, type ConfigSnapshotView } from 'mini-harness/ui-runtime/config';
import { ConfigurationForm, Field } from 'mini-harness/ui-components';
import { ConfigSchema } from './shared.ts';
declare module 'mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'example-notes': 'saved' | 'label';
  }
}
export const inject = ['miniSlots', 'locale'];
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
    { key: id + ':note', metadata: { placement: 'turn' } },
  );
  const Output = ctx.miniSlots.bind(
    (_owner: Observable<ToolViewProps>) => ({}),
    ({ tool, t }) => (tool.state === 'finished' ? <p role="status">{t('saved')}</p> : null),
    'example-notes',
  );
  ctx.miniSlots.register('tool.call.toolview', ctx.miniSlots.factory('tool.call.card', { output: Output }), {
    key: 'save_task_note',
    metadata: { title: { en: 'Save task note', zh: '保存任务笔记' } },
  });
  const form = clientConfig(ctx, ConfigSchema);
  ctx.miniSlots.register(
    'settings.section',
    ctx.miniSlots.bind(
      (_: Observable<SlotViewProps<'root'>>) => ({
        hooks: { config: form },
        save: (data: FormData, version: string) => form.save({ label: String(data.get('label')) }, version),
        restore: form.restore,
      }),
      Configuration,
      'example-notes',
    ),
    { id: 'task-notes', metadata: { title: { en: 'Task notes', zh: '任务笔记' } } },
  );
}
function Configuration({
  useConfig,
  save,
  restore,
  signal,
  t,
  formatError,
}: SlotViewProps<'root'> &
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
        <Field label={t('label')}>
          <input name="label" defaultValue={config.label} />
        </Field>
      )}
    </ConfigurationForm>
  );
}
