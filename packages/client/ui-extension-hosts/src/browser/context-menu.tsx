import { useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { FactoryViewProps, PropsLocale } from '@mini-harness/ui-slots/browser/api';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { Button, Icon, IconButton, Menu, type PopupOpening } from '@mini-harness/ui-components';
import type { ContextMenuButtonProps, MenuAction } from './api.ts';

const placement = { align: 'end' } as const;

function Contents({
  target,
  actions,
  signal,
  close,
  text,
  formatError,
}: ContextMenuButtonProps & PopupOpening & PropsLocale<'extension-hosts'>) {
  const [captured] = useState({ target, actions });
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  async function run(action: MenuAction) {
    if (pending || action.disabled || signal.aborted) return;
    setPending(true);
    try {
      await action.run(signal);
      if (!signal.aborted) close();
    } catch (error) {
      if (!signal.aborted) setFailure(error);
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }
  return (
    <>
      {captured.actions.map((action) => (
        <Button
          key={action.id}
          role="menuitem"
          variant={action.danger ? 'danger' : 'quiet'}
          disabled={pending || action.disabled}
          onClick={() => void run(action)}
        >
          {action.icon && (
            <Slot
              name="contextMenu.icon"
              signal={signal}
              entryKey={action.icon.key}
              owner={{ icon: action.icon }}
              fallback={<Icon name={action.icon.fallback ?? 'plugin'} />}
            />
          )}
          {text(action.label)}
        </Button>
      ))}
      <Slot
        name="contextMenu.content"
        signal={signal}
        entryKey={captured.target.kind}
        owner={{ target: captured.target, dismiss: close }}
      />
      {failure !== undefined && <p role="alert">{formatError(failure)}</p>}
    </>
  );
}

export function registerContextMenu(ctx: Context) {
  const View = ctx.miniSlots.bind(
    (_owner: Observable<FactoryViewProps<'contextMenu.button'>>) => ({
      hooks: { contents: ctx.miniSlots.outlet('contextMenu.content') },
    }),
    'extension-hosts',
  )(function ContextMenu(props) {
    const { target, label, actions, signal, useContents, text } = props;
    const custom = useContents((entries) => entries.some((entry) => entry.key === target.kind));
    return (
      <Menu
        signal={signal}
        label={text(label)}
        placement={placement}
        trigger={(trigger) => (
          <IconButton
            {...trigger}
            name="ellipsis"
            label={text(label)}
            disabled={!custom && actions.length === 0}
          />
        )}
      >
        {(opening) => <Contents {...props} {...opening} />}
      </Menu>
    );
  });
  ctx.miniSlots.registerFactory('contextMenu.button', View, {
    scope: 'root',
    slots: {},
    children: {
      'contextMenu.icon': { kind: 'keyed', scope: 'root' },
      'contextMenu.content': { kind: 'keyed', scope: 'root' },
    },
  });
}
