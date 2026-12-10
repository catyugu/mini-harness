import { SettingsSelect } from '@mini-harness/client-settings/browser/configuration-field';
import { useSyncExternalStore } from 'react';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { messageModes, isRunning } from '@mini-harness/conversation-execution/stream';
import { ChoicePicker } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import { modeLabel } from '@mini-harness/client-conversation/browser/queue-view';
import { SendButton } from '@mini-harness/client-conversation/browser/composer-controls';

export function registerSendingModeView(ctx: Context) {
  const { miniSendingMode: mode, miniRunProjection: runs, miniComposer: model } = ctx;
  ctx.miniSettingsRegistry.register(
    browserPluginId(ctx),
    {
      id: 'message-mode',
      sectionId: 'general',
      View(context) {
        return (
          <SettingsSelect
            context={context}
            field="messageMode"
            label="Default sending mode"
            description="Default handling of new messages while the agent is running."
            options={messageModes.map((value) => ({ value, label: modeLabel[value] }))}
          />
        );
      },
    },
    browserPluginSettings(ctx),
  );
  const subscribeMode = (listener: () => void) => ctx.on('composer/delivery-changed', listener);
  const subscribeRun = (listener: () => void) => runs.subscribe(['run'], listener);
  const active = () => isRunning(runs.get().run);
  const choices = messageModes.map((value) => ({ value, label: modeLabel[value] }));
  ctx.miniSlots.register(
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

  ctx.miniSlots.register(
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
