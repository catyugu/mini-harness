import type { Context } from 'mini-harness/cordis';

import { browserPluginId, browserPluginSettings } from 'mini-harness/ui-runtime/plugin-settings';
import { useSettingsField } from 'mini-harness/ui-settings/field';
import { toolCard, toolRecordOwner } from 'mini-harness/conversation/tool-record';
import type { SettingsContribution } from 'mini-harness/ui-settings';

export const inject = ['miniMessages', 'miniSettingsRegistry'];

export function apply(ctx: Context) {
  ctx.miniMessages.registerRecord(browserPluginId(ctx), 'note', function Note({ record }) {
    return (
      <p role="status">
        {record.title}: {String(record.content ?? '')}
      </p>
    );
  });
  ctx.miniMessages.registerRecord(
    toolRecordOwner,
    'save_task_note',
    toolCard({
      output: ({ state }) => (state === 'finished' ? <p role="status">Saved to task notes</p> : undefined),
    }),
  );
  const configuration = browserPluginSettings<{ label: string }>(ctx);
  ctx.miniSettingsRegistry.registerSection({ id: 'task-notes', title: 'Task notes' });
  ctx.miniSettingsRegistry.register(
    browserPluginId(ctx),
    {
      sectionId: 'task-notes',
      id: 'task-notes',
      View({ signal }) {
        const { value, set, pending, error } = useSettingsField(configuration, signal, 'label');
        return (
          <label className="ui-field">
            <span>Task note label</span>
            <input
              key={value}
              defaultValue={value}
              disabled={pending}
              onBlur={({ currentTarget }) => void set(currentTarget.value)}
            />
            <p className="hint form-error" role="alert">
              {error}
            </p>
          </label>
        );
      },
    } satisfies SettingsContribution,
  );
}
