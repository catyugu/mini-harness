import { useSyncExternalStore } from 'react';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { messageModes, isRunning, type MessageMode } from '@mini-harness/conversation-execution/stream';
import { ChoicePicker, fromMarkup, required } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import { modeLabel } from '@mini-harness/conversation/browser/queue-view';
import { SendButton } from '@mini-harness/conversation/browser/composer-controls';

export function registerSendingModeView(ctx: Context) {
  const { miniSendingMode: mode, miniRunProjection: runs, miniComposer: model } = ctx;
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
    browserPluginSettings(ctx),
  );
  const subscribeMode = (listener: () => void) => ctx.on('composer/delivery-changed', listener);
  const subscribeRun = (listener: () => void) => runs.subscribe(['run'], listener);
  const active = () => isRunning(runs.get().run);
  const choices = messageModes.map((value) => ({ value, label: modeLabel[value] }));
  ctx.miniSlots.registerView(
    'conversation.composer-submit',
    function ComposeWithMode() {
      const running = useSyncExternalStore(subscribeRun, active);
      const selected = useSyncExternalStore(subscribeMode, mode.get);
      return (
        <SendButton model={model} runs={runs} label={running ? 'Send with ' + modeLabel[selected] : 'Send'} />
      );
    },
    { key: 'send', priority: 1 },
  );

  ctx.miniSlots.registerView(
    'conversation.composer-delivery',
    function ModePicker({ signal }) {
      const running = useSyncExternalStore(subscribeRun, active);
      const selected = useSyncExternalStore(subscribeMode, mode.get);
      return (
        <ChoicePicker
          label="Message sending mode"
          choices={running ? choices : []}
          value={selected}
          onSelect={mode.set}
          signal={signal}
        />
      );
    },
    { key: 'send-mode' },
  );
}
