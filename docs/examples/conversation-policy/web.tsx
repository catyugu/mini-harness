import { useSyncExternalStore } from 'react';
import { browserPluginSettings } from 'mini-harness/ui-runtime/plugin-settings';
import type { Context } from 'mini-harness/cordis';

export const inject = ['miniSlots'];

export function apply(ctx: Context) {
  const settings = browserPluginSettings<{ mode: string }>(ctx);
  const read = () => settings.get().mode;
  ctx.miniSlots.register(
    'conversation.composer-policy',
    function ExamplePolicy({ signal }) {
      const mode = useSyncExternalStore(settings.subscribe, read);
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
