import {
  clientConfig,
  SettingsFormModel,
  settingsTextField,
} from '@mini-harness/plugin-configuration/client';
import { ConfigSchema } from './shared.ts';
import { messageModes } from '@mini-harness/conversation-stream';
import { ChoiceField } from '@mini-harness/ui-primitives';
import { useEffect } from 'react';
import type { Context } from '@mini-harness/cordis';
import { en, zh } from './browser/locale.ts';

function registerSendingModeView(ctx: Context) {
  ctx.locale.register('sending-mode', { en, zh });
  const config = clientConfig(ctx, ConfigSchema);

  const form = new SettingsFormModel(config, [settingsTextField('messageMode')], ctx.fiber.signal);
  ctx.miniSlots.inject('settings.general.item', () =>
    ctx.miniSlots.register(
      {
        name: 'settings.general.item',
        id: config.id,
        locale: 'sending-mode',
        store: form,
      },
      function SendingSettings({ useStore, actions, t, formatError }) {
        const state = useStore((value) => value);
        useEffect(() => actions.discard, [actions]);
        const options = messageModes.map((id) => ({ id, label: t(id) }));
        const selected = state.fields.messageMode.text;
        const label = t('messageMode');
        return (
          <ChoiceField
            label={label}
            description={t('description')}
            options={options}
            selected={selected}
            state={state}
            formatError={formatError}
            onSelect={(value) => {
              actions.edit('messageMode', value);
              void actions.save();
            }}
          />
        );
      },
    ),
  );
}

export default {
  inject: ['miniConfig', 'miniSlots', 'miniSettings', 'locale'],
  apply: registerSendingModeView,
};
