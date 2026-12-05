import type { Context } from 'mini-harness/cordis';

import { browserPluginId, browserPluginSettings } from 'mini-harness/ui-runtime/plugin-settings';
import type { BrowserPrimitives } from 'mini-harness/ui-primitives';
import type { RecordRenderer } from 'mini-harness/conversation/history';
import { toolCard, toolRecordOwner } from 'mini-harness/conversation/tool-record';
import type { SettingsContribution } from 'mini-harness/ui-settings';

export const inject = ['miniPrimitives', 'miniMessages', 'miniSettingsRegistry'];

export function apply(ctx: Context) {
  const miniPrimitives: BrowserPrimitives = ctx.miniPrimitives;
  const renderRecord: RecordRenderer = (record) =>
    miniPrimitives.status(record.title + ': ' + String(record.content ?? ''));
  ctx.effect(() => ctx.miniMessages.registerRecord(browserPluginId(ctx), 'note', renderRecord));
  ctx.effect(() =>
    ctx.miniMessages.registerRecord(
      toolRecordOwner,
      'save_task_note',
      toolCard({
        output: ({ state }) =>
          state === 'finished' ? miniPrimitives.status('Saved to task notes') : undefined,
      }),
    ),
  );
  ctx.miniSettingsRegistry.registerSection({ id: 'task-notes', title: 'Task notes' }, ctx.fiber.signal);
  ctx.effect(() =>
    ctx.miniSettingsRegistry.register(
      browserPluginId(ctx),
      {
        sectionId: 'task-notes',
        id: 'task-notes',
        render({ bind }) {
          const input = document.createElement('input');
          const field = miniPrimitives.field('Task note label', input);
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
    ),
  );
}
