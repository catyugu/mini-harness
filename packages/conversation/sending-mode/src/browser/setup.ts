import { registerSendingModeView } from './sending-mode-view.ts';
import { isRunning, type MessageMode } from '@mini-harness/conversation-execution/stream';
import type { Context } from 'mini-harness/cordis';

export interface SendingModeData {
  get(): MessageMode;
  set(mode: MessageMode): void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniSendingMode: SendingModeData;
  }
}

const setup = (ctx: Context) => {
  const { miniRunProjection: runs, miniSelection: selection, miniSessions: sessions } = ctx;
  const choices = new Map<string, MessageMode>();
  const notify = () => ctx.emit('composer/delivery-changed');
  ctx.on('selection/changed', notify);
  let { messageMode } = ctx.fiber.effectiveConfig as { messageMode: MessageMode };
  ctx.on('internal/update', (config: { messageMode: MessageMode }) => {
    messageMode = config.messageMode;
    notify();
  });
  sessions.subscribe(() => {
    for (const id of choices.keys()) if (!sessions.find(id)) choices.delete(id);
  }, ctx.fiber.signal);
  function get() {
    const id = selection.activeConversation;
    return (id ? choices.get(id) : undefined) ?? messageMode;
  }
  ctx.on('composer/delivery', () => (isRunning(runs.get().run) ? get() : undefined));
  ctx.provide('miniSendingMode', {
    get,
    set(mode) {
      const id = selection.activeConversation;
      if (!id) return;
      choices.set(id, mode);
      notify();
    },
  });
  ctx.inject(['miniSlots', 'miniSettingsRegistry', 'miniComposer'], registerSendingModeView);
};

export default {
  inject: ['miniRunProjection', 'miniSelection', 'miniSessions'],
  provide: ['miniSendingMode'],
  apply: setup,
};
