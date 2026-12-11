import { clientConfig } from '@mini-harness/ui-runtime/config';
import { ConfigSchema } from '@mini-harness/sending-mode/config';
import { messageModes } from '@mini-harness/conversation/stream';
import { SelectField } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import type { SlotProps } from '@mini-harness/ui-slots/browser/api';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { en, zh } from './locale.ts';

export function registerSendingModeView(ctx: Context) {
  ctx.locale.register('sending-mode', { en, zh });
  const config = clientConfig(ctx, ConfigSchema);
  const Settings = ctx.miniSlots.bind(
    (_owner: Observable<SlotProps<'settings.general.group.interaction.item'>>) => ({
      hooks: { config },
      save: config.save,
    }),
    function SendingSettings({ signal, useConfig, save, t, formatError }) {
      const state = useConfig((value) => value);
      return (
        <SelectField
          formatError={formatError}
          signal={signal}
          name="messageMode"
          value={state.config.messageMode}
          label={t('messageMode')}
          description={t('description')}
          options={messageModes.map((value) => ({ value, label: t(value) }))}
          save={(messageMode) => save({ messageMode }, state.version)}
          disabled={!state.editable}
          reason={state.reason}
        />
      );
    },
    'sending-mode',
  );
  ctx.miniSlots.register('settings.general.group.interaction.item', Settings, { id: config.id });
}
