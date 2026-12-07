import { browserPluginSettings } from 'mini-harness/ui-runtime/plugin-settings';
import type { Context } from 'mini-harness/cordis';
import type { SlotRenderer } from 'mini-harness/ui-slots';

declare module 'mini-harness/ui-slots' {
  interface SlotMap {
    'conversation.composer-policy': { kind: 'single' };
  }
}

export const inject = ['miniSlots'];

export function apply(ctx: Context) {
  const settings = browserPluginSettings(ctx);
  const renderPolicy: SlotRenderer = (signal) => {
    const mode = document.createElement('select');
    mode.setAttribute('aria-label', 'Example tool policy');
    mode.add(new Option('Read-only', 'read-only'));
    mode.add(new Option('Standard', 'standard'));
    mode.value = settings.get<string>('mode');
    const release = settings.subscribe<string>('mode', (value) => {
      mode.value = value;
    });
    signal.addEventListener('abort', release, { once: true });
    mode.onchange = () => void settings.set('mode', mode.value);
    return mode;
  };
  ctx.effect(() =>
    ctx.miniSlots.register('conversation.composer-policy', renderPolicy, { key: 'example-tool-policy' }),
  );
}
