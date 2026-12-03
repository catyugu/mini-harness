import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { messageModes, type MessageMode } from '@mini-harness/sessions/queue';
import { modeLabel } from './queue-view.ts';
import { fromMarkup, required } from '@mini-harness/ui-primitives/primitives';
import type { Context } from 'mini-harness/cordis';
import { createComposerModel } from './composer-model.ts';
import { mountComposer } from './composer-view.ts';
const setup = (ctx: Context) => {
  const settings = browserPluginSettings(ctx);
  ctx.effect(() =>
    ctx.miniSettingsRegistry.register(
      browserPluginId(ctx),
      {
        id: 'message-mode',
        sectionId: 'general',
        render({ bind }) {
          const content = fromMarkup(
            '<div><label class="ui-field ui-field-wide"><span><strong>Default sending mode</strong><small>Default handling of new messages while the agent is running.</small></span></label></div>',
          );
          const control = document.createElement('select');
          control.setAttribute('aria-label', 'Default sending mode');
          for (const mode of messageModes) control.add(new Option(modeLabel[mode], mode));
          required(content.querySelector('label')).append(control);
          content.append(
            bind<MessageMode>(control, 'messageMode', {
              read: (value) => {
                control.value = value;
              },
              write: () => control.value as MessageMode,
            }),
          );
          return content;
        },
      },
      settings,
    ),
  );
  const model = createComposerModel(ctx, settings);
  ctx.provide('miniComposer', model);
  ctx.effect(() =>
    ctx.miniSlots.register('conversation.composer-view', (signal) => mountComposer(ctx, signal), {
      key: 'composer',
    }),
  );
};
export default {
  inject: [
    'miniConversation',
    'miniRunProjection',
    'miniSelection',
    'miniSessions',
    'harnessBrowser',
    'miniSlots',
    'miniPrimitives',
    'miniSettingsRegistry',
  ],
  provide: ['miniComposer'],
  apply: setup,
};
