import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import {
  defaultMessageMode,
  messageModes,
  isRunning,
  type MessageMode,
} from '@mini-harness/conversation-execution/stream';
import { fromMarkup, required } from '@mini-harness/ui-primitives/primitives';
import type { Context } from 'mini-harness/cordis';
import { modeLabel } from './queue-view.ts';
import { createSendButton } from './composer.ts';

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
  const { miniRunProjection: runs, miniSelection: selection } = ctx;
  const changes = new EventTarget();
  const notify = () => {
    changes.dispatchEvent(new Event('change'));
    ctx.emit('composer/delivery-changed');
  };
  settings.subscribe('messageMode', notify);
  const choices = new Map<string, MessageMode>();
  const getMode = () => {
    const id = selection.activeConversation;
    return (
      (id ? choices.get(id) : undefined) ?? settings.get<MessageMode>('messageMode') ?? defaultMessageMode
    );
  };
  ctx.on('composer/delivery', () => (isRunning(runs.get().run) ? getMode() : undefined));
  ctx.effect(() =>
    ctx.miniSlots.register(
      'conversation.composer-submit',
      (signal) => {
        const button = createSendButton(ctx, signal, () =>
          isRunning(runs.get().run) ? 'Send with ' + modeLabel[getMode()] : 'Send',
        );
        changes.addEventListener('change', button.render, { signal });
        selection.subscribe(button.render, signal);
        return button.node;
      },
      { key: 'send', priority: 1 },
    ),
  );
  ctx.effect(() =>
    ctx.miniSlots.register(
      'conversation.composer-delivery',
      (signal) => {
        const control = document.createElement('select');
        control.className = 'small-button';
        control.setAttribute('aria-label', 'Message sending mode');
        for (const mode of messageModes) control.add(new Option(modeLabel[mode], mode));
        const render = () => {
          control.hidden = !isRunning(runs.get().run);
          control.value = getMode();
        };
        control.onchange = () => {
          const id = selection.activeConversation;
          if (id) choices.set(id, control.value as MessageMode);
          notify();
        };
        selection.subscribe(render, signal);
        changes.addEventListener('change', render, { signal });
        runs.subscribe(['run'], render, signal);
        render();
        return control;
      },
      { key: 'send-mode' },
    ),
  );
};

export default {
  inject: ['miniRunProjection', 'miniSelection', 'miniSlots', 'miniSettingsRegistry', 'miniComposer'],
  apply: setup,
};
