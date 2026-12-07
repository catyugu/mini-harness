import { browserPluginId } from '@mini-harness/ui-runtime/plugin-settings';
import {
  messageModes,
  isRunning,
  type MessageMode,
} from '@mini-harness/conversation-execution/stream';
import { choicePicker, fromMarkup, required } from '@mini-harness/ui-primitives/primitives';
import type { Context } from 'mini-harness/cordis';
import { modeLabel } from './queue-view.ts';
import { createSendButton } from './composer.ts';

const setup = (ctx: Context) => {
  const { miniSendingMode: mode, miniRunProjection: runs } = ctx;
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
      mode.configuration,
    ),
  );
  ctx.effect(() =>
    ctx.miniSlots.register(
      'conversation.composer-submit',
      (signal) => {
        const button = createSendButton(ctx, signal, () =>
          isRunning(runs.get().run) ? 'Send with ' + modeLabel[mode.get()] : 'Send',
        );
        mode.subscribe(button.render, signal);
        return button.node;
      },
      { key: 'send', priority: 1 },
    ),
  );
  ctx.effect(() =>
    ctx.miniSlots.register(
      'conversation.composer-delivery',
      (signal) => {
        const modes = messageModes.map((value) => ({ value, label: modeLabel[value] }));
        const picker = choicePicker<MessageMode>(
          'Message sending mode',
          (value) => mode.set(value),
          signal,
        );
        const render = () => picker.update(isRunning(runs.get().run) ? modes : [], mode.get());
        mode.subscribe(render, signal);
        runs.subscribe(['run'], render, signal);
        render();
        return picker.node;
      },
      { key: 'send-mode' },
    ),
  );
};

export default {
  inject: ['miniSendingMode', 'miniRunProjection', 'miniSlots', 'miniSettingsRegistry', 'miniComposer'],
  apply: setup,
};
