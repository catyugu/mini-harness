import { useEffect, useState } from 'react';
import { clientConfig, SettingsFormModel, settingsTextField } from '@catyugu/mini-harness/ui-runtime';
import { Button, Icon, Menu } from '@catyugu/mini-harness/ui-primitives';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { LocaleService } from '@catyugu/mini-harness/client-locale';
import { ConfigSchema } from './shared.ts';

declare module '@catyugu/mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'example-policy': 'label' | 'readOnly' | 'standard';
  }
}
export const inject = ['miniSlots', 'miniConfig', 'locale'];
export function apply(ctx: Context) {
  const locale: LocaleService = ctx.locale;
  locale.register('example-policy', {
    en: { label: 'Example tool policy', readOnly: 'Read-only', standard: 'Standard' },
    zh: { label: '示例工具策略', readOnly: '只读', standard: '标准' },
  });
  const configuration = clientConfig(ctx, ConfigSchema);
  const form = new SettingsFormModel(configuration, [settingsTextField('mode')], ctx.fiber.signal);
  ctx.miniSlots.inject('conversation.composer-policy', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.composer-policy',
        key: 'example-tool-policy',
        store: form,
        locale: 'example-policy',
      },
      function Policy({ useStore, actions, t, formatError }) {
        const state = useStore((value) => value);
        const [open, setOpen] = useState(false);
        useEffect(() => actions.discard, [actions]);
        const items = [
          { id: 'read-only', label: t('readOnly') },
          { id: 'standard', label: t('standard') },
        ];
        const selected = state.fields.mode.text;
        const label = t('label');
        const caption = items.find(({ id }) => id === selected)!.label;
        return (
          <>
            <Menu
              open={open}
              onClose={() => setOpen(false)}
              role="listbox"
              label={label}
              autoFocus
              items={items}
              selectedId={selected}
              side="top"
              onSelect={(mode) => {
                actions.edit('mode', mode);
                void actions.save();
              }}
              anchor={
                <Button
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
            {state.reason ? <p role="status">{formatError(state.reason)}</p> : null}
            {state.error ? <p role="alert">{formatError(state.error)}</p> : null}
          </>
        );
      },
    ),
  );
}
