import { Check } from 'typebox/value';
import { ConfigSchema } from '@mini-harness/sending-mode/config';
import { browserPluginId } from '@mini-harness/ui-runtime/config';
import { registerSendingModeView } from './sending-mode-view.tsx';
import { isRunning, type MessageMode } from '@mini-harness/conversation-execution/stream';
import type { Context } from 'mini-harness/cordis';

export interface SendingModeData {
  getSnapshot(): MessageMode;
  subscribe(listener: () => void): () => void;
  set(mode: MessageMode): void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniSendingMode: SendingModeData;
  }
}

const setup = (ctx: Context) => {
  const { miniSelection: selection, miniSessions: sessions } = ctx;
  const config = ctx.miniConfig.resolve(browserPluginId(ctx));
  const choices = new Map<string, MessageMode>();
  const notify = () => ctx.emit('composer/delivery-changed');
  ctx.on('selection/changed', notify);
  ctx.effect(() => config.subscribe(notify));
  ctx.effect(() =>
    sessions.subscribe(() => {
      for (const id of choices.keys()) if (!sessions.find(id)) choices.delete(id);
    }),
  );
  function get() {
    const id = selection.activeConversation;
    const value = config.getSnapshot()?.config;
    if (!Check(ConfigSchema, value)) throw new Error('Sending configuration is unavailable');
    return (id ? choices.get(id) : undefined) ?? value.messageMode;
  }
  ctx.on('composer/delivery', () => {
    const id = selection.activeConversation;
    const run = id ? sessions.acquire(id, selection.signal).getSnapshot().run : undefined;
    return isRunning(run) ? get() : undefined;
  });
  ctx.provide('miniSendingMode', {
    getSnapshot: get,
    subscribe: (listener: () => void) => ctx.on('composer/delivery-changed', listener),
    set(mode) {
      const id = selection.activeConversation;
      if (!id) return;
      choices.set(id, mode);
      notify();
    },
  });
  ctx.inject(['miniSlots', 'miniSettings', 'miniComposer', 'locale'], registerSendingModeView);
};

export default {
  inject: ['miniSelection', 'miniSessions', 'miniConfig'],
  provide: ['miniSendingMode'],
  apply: setup,
};
