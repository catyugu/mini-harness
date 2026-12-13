import { clientConfig, SettingsFormModel, settingsTextField } from '@mini-harness/ui-runtime';
import { ConfigSchema } from '../index.ts';
import { messageModes } from '@mini-harness/conversation/stream';
import { Button, Icon, Menu } from '@mini-harness/ui-primitives';
import { useEffect, useState } from 'react';
import css from './settings.module.css';
import type { Context } from '@mini-harness/cordis';
import { en, zh } from './locale.ts';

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
        const [open, setOpen] = useState(false);
        useEffect(() => actions.discard, [actions]);
        const options = messageModes.map((id) => ({ id, label: t(id) }));
        const selected = state.fields.messageMode.text;
        const label = t('messageMode');
        const caption = options.find(({ id }) => id === selected)!.label;
        return (
          <div className={css.field!} aria-busy={state.saving || undefined}>
            <span className={css.label!}>
              <strong>{label}</strong>
              <small>{t('description')}</small>
            </span>
            <Menu
              open={open}
              onClose={() => setOpen(false)}
              role="listbox"
              label={label}
              autoFocus
              items={options}
              selectedId={selected}
              onSelect={(value) => {
                actions.edit('messageMode', value);
                void actions.save();
              }}
              anchor={
                <Button
                  variant="outline"
                  disabled={!state.writable || state.saving}
                  aria-label={label + ': ' + caption}
                  aria-haspopup="listbox"
                  aria-expanded={open}
                  onClick={() => setOpen(!open)}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                      event.preventDefault();
                      setOpen(true);
                    }
                  }}
                >
                  {caption}
                  <Icon name="chevron" />
                </Button>
              }
            />
            {state.reason ? <p className={css.notice!}>{formatError(state.reason)}</p> : null}
            {state.error ? (
              <p className={css.error!} role="alert">
                {formatError(state.error)}
              </p>
            ) : null}
          </div>
        );
      },
    ),
  );
}

export default {
  inject: ['miniConfig', 'miniSlots', 'miniSettings', 'locale'],
  apply: registerSendingModeView,
};
