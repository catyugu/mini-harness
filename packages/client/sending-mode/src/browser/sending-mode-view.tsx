import { clientConfig } from '@mini-harness/ui-runtime/config';
import { ConfigSchema } from '@mini-harness/sending-mode/config';
import { messageModes, isRunning } from '@mini-harness/conversation-execution/stream';
import { ChoicePicker, IconButton, SelectField } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import type { ClientSession } from '@mini-harness/client-conversation/browser/session-data';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';

export function registerSendingModeView(ctx: Context) {
  ctx.locale.register('sending-mode', { en, zh });
  const { miniSendingMode: mode, miniSelection: selection } = ctx;
  const config = clientConfig(ctx, ConfigSchema);
  const Settings = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({ hooks: { config }, save: config.save }),
    function SendingSettings({ signal, useConfig, save, t, formatError }) {
      const state = useConfig((value) => value);
      return (
        <SelectField
          formatError={formatError}
          signal={signal}
          name="messageMode"
          value={state.config.messageMode}
          label={t('defaultMode')}
          description={t('defaultDescription')}
          options={messageModes.map((value) => ({ value, label: t(value) }))}
          save={(messageMode) => save({ messageMode }, state.version)}
          disabled={!state.editable}
          reason={state.reason}
        />
      );
    },
    'sending-mode',
  );
  ctx.miniSlots.register('settings.section.general', Settings, { key: config.id });
  let session: ClientSession | undefined;
  const attach = () => {
    session = selection.activeConversation
      ? ctx.miniSessions.acquire(
          selection.activeConversation,
          AbortSignal.any([selection.signal, ctx.fiber.signal]),
        )
      : undefined;
  };
  ctx.on('selection/changed', attach);
  attach();
  const empty = { getSnapshot: () => undefined, subscribe: (_listener: () => void) => () => {} };
  const hooks = { mode, selection, session: () => session ?? empty };
  const Submit = ctx.miniSlots.bind(
    (_owner: SlotViewProps & { disabled: boolean; label: string }) => ({ hooks }),
    function Submit({ disabled, label, useMode, useSelection, useSession, t }) {
      useSelection((value) => value.sessionId);
      const selected = useMode((value) => value);
      const running = useSession((value) => isRunning(value?.run));
      return (
        <IconButton
          id="send"
          name="send"
          type="submit"
          data-variant="primary"
          disabled={disabled}
          label={running ? t('sendWith', { mode: t(selected) }) : label}
        />
      );
    },
    'sending-mode',
  );
  ctx.miniSlots.register('conversation.composer-submit', Submit, { key: 'send', priority: 1 });
  const Picker = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({ hooks, select: mode.set }),
    function ModePicker({ signal, useSelection, useSession, useMode, select, t }) {
      useSelection((value) => value.sessionId);
      const running = useSession((value) => isRunning(value?.run));
      const selected = useMode((value) => value);
      return (
        <ChoicePicker
          label={t('messageMode')}
          choices={running ? messageModes.map((value) => ({ value, label: t(value) })) : []}
          value={selected}
          onSelect={select}
          signal={signal}
        />
      );
    },
    'sending-mode',
  );
  ctx.miniSlots.register('conversation.composer-delivery', Picker, { key: 'send-mode' });
}
