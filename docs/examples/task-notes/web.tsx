import type { Context } from 'mini-harness/cordis';

import { browserPluginId, browserPluginSettings } from 'mini-harness/ui-runtime/plugin-settings';
import { field as labeledField } from 'mini-harness/ui-components';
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
  ctx.miniSettingsRegistry.registerSection({ id: 'task-notes', title: 'Task notes' });
  ctx.miniSettingsRegistry.register(
    browserPluginId(ctx),
    {
      sectionId: 'task-notes',
      id: 'task-notes',
      render({ bind }) {
        const input = document.createElement('input');
        const field = labeledField('Task note label', input);
        field.append(
          bind<string>(input, 'label', {
            read(value) {
              input.value = value;
            },
            write() {
              return input.value;
            },
          }),
        );
        return field;
      },
    } satisfies SettingsContribution,
    browserPluginSettings(ctx),
  );
}
