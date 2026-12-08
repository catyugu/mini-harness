import { useSyncExternalStore } from 'react';
import { browserPluginSettings } from 'mini-harness/ui-runtime/plugin-settings';
import type { Context } from 'mini-harness/cordis';

export const inject = ['miniSlots'];

export function apply(ctx: Context) {
  const settings = browserPluginSettings(ctx);
  const subscribe = (listener: () => void) => {
    const controller = new AbortController();
    settings.onUpdate(listener, controller.signal);
    return () => controller.abort();
  };
  const read = () => settings.get<string>('mode');
  ctx.miniSlots.registerView(
    'conversation.composer-policy',
    function ExamplePolicy({ signal }) {
      const mode = useSyncExternalStore(subscribe, read);
      return (
        <select
          aria-label="Example tool policy"
          value={mode}
          onChange={({ currentTarget }) => {
            if (!signal.aborted) void settings.patch({ mode: currentTarget.value });
          }}
        >
          <option value="read-only">Read-only</option>
          <option value="standard">Standard</option>
        </select>
      );
    },
    { key: 'example-tool-policy' },
  );
}
