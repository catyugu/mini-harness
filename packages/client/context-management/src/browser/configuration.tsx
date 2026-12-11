import { useRef } from 'react';
import type { Context } from 'mini-harness/cordis';
import { clientConfig } from '@mini-harness/ui-runtime/config';
import { ConfigSchema } from '@mini-harness/context-management/config';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { ContextSettingsForm } from './form.tsx';
import { en, zh } from './locale.ts';

function setup(ctx: Context) {
  ctx.locale.register('context-settings', { en, zh });
  const configuration = clientConfig(ctx, ConfigSchema);
  const Picker = ctx.miniSlots.factory('models.picker');
  const View = ctx.miniSlots.bind(
    (_owner: Observable<SlotViewProps<'root'>>) => ({
      hooks: { config: configuration },
      Picker,
      write: configuration.save,
      restore: configuration.restore,
    }),
    function ContextConfiguration({ signal, useConfig, Picker, write, restore, t, formatError }) {
      const state = useConfig((value) => value);
      const version = useRef(state.version);
      return (
        <ContextSettingsForm
          formatError={formatError}
          Picker={Picker}
          initial={state.config}
          signal={signal}
          write={async (config) => {
            const accepted = await write(config, version.current);
            version.current = accepted.version;
            return accepted.config;
          }}
          restore={async () => {
            const accepted = await restore(version.current);
            version.current = accepted.version;
            return accepted.config;
          }}
          canRestore={state.override !== null}
          disabled={!state.editable}
          reason={state.reason}
          t={t}
        />
      );
    },
    'context-settings',
  );
  ctx.miniSlots.register('settings.section', View, {
    id: 'context',
    order: 40,
    metadata: { title: { en: 'Context', zh: '上下文' }, icon: 'file-text' },
  });
}
export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: setup };
