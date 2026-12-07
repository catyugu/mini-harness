import { registerSendingModeView } from './sending-mode-view.ts';
import { browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import type { PluginConfiguration } from '@mini-harness/plugin-api/plugin-configuration';
import { isRunning, type MessageMode } from '@mini-harness/conversation-execution/stream';
import type { Context } from 'mini-harness/cordis';

export interface SendingModeData {
  readonly configuration: PluginConfiguration;
  get(): MessageMode;
  set(mode: MessageMode): void;
  subscribe(listener: () => void, signal: AbortSignal): void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniSendingMode: SendingModeData;
  }
}

const setup = (ctx: Context) => {
  const configuration = browserPluginSettings(ctx);
  const { miniRunProjection: runs, miniSelection: selection, miniSessions: sessions } = ctx;
  const changes = new EventTarget();
  const choices = new Map<string, MessageMode>();
  const notify = () => {
    changes.dispatchEvent(new Event('change'));
    ctx.emit('composer/delivery-changed');
  };
  configuration.subscribe('messageMode', notify);
  sessions.subscribe(() => {
    for (const id of choices.keys()) if (!sessions.find(id)) choices.delete(id);
  }, ctx.fiber.signal);
  function get() {
    const id = selection.activeConversation;
    return (id ? choices.get(id) : undefined) ?? configuration.get<MessageMode>('messageMode');
  }
  ctx.on('composer/delivery', () => (isRunning(runs.get().run) ? get() : undefined));
  ctx.provide('miniSendingMode', {
    configuration,
    get,
    set(mode) {
      const id = selection.activeConversation;
      if (!id) return;
      choices.set(id, mode);
      notify();
    },
    subscribe(listener, signal) {
      changes.addEventListener('change', listener, { signal });
      selection.subscribe(listener, signal);
    },
  });
  ctx.inject(['miniSlots', 'miniSettingsRegistry', 'miniComposer'], registerSendingModeView);
};

export default {
  inject: ['miniRunProjection', 'miniSelection', 'miniSessions'],
  provide: ['miniSendingMode'],
  apply: setup,
};
