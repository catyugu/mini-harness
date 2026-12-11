import { useEffect, useId, useRef, useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { FactoryViewProps } from '@mini-harness/ui-slots/browser/api';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { Button, Icon, IconButton, optionIndex, usePopover } from '@mini-harness/ui-components';
import type { ContextMenuButtonProps, MenuAction } from './api.ts';

const placement = { align: 'end' } as const;

export function registerContextMenu(ctx: Context) {
  const Menu = ctx.miniSlots.bind(
    (_owner: Observable<FactoryViewProps<'contextMenu.button'>>) => ({
      hooks: { contents: ctx.miniSlots.outlet('contextMenu.content') },
    }),
    function ContextMenu({ target, label, actions, signal, useContents, text, formatError }) {
      const popup = usePopover(signal, placement);
      const id = useId();
      const [captured, setCaptured] = useState<
        Pick<ContextMenuButtonProps, 'target' | 'actions'> & { signal: AbortSignal }
      >();
      const [pending, setPending] = useState(false);
      const [failure, setFailure] = useState<unknown>();
      const opening = useRef<AbortController>(undefined);
      const custom = useContents((entries) => entries.some((entry) => entry.key === target.kind));
      function open() {
        opening.current?.abort();
        opening.current = new AbortController();
        setCaptured({ target, actions, signal: opening.current.signal });
        setPending(false);
        setFailure(undefined);
        popup.show();
      }
      function dismiss() {
        opening.current?.abort();
        popup.hide();
        popup.trigger.current?.focus();
      }
      useEffect(() => {
        if (captured)
          popup.panel.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
      }, [captured]);
      useEffect(() => () => opening.current?.abort(), []);
      async function run(action: MenuAction, openingSignal: AbortSignal) {
        const request = AbortSignal.any([signal, openingSignal]);
        if (pending || request.aborted) return;
        setPending(true);
        try {
          await action.run(request);
          if (!request.aborted) dismiss();
        } catch (error) {
          if (!request.aborted) setFailure(error);
        } finally {
          if (!request.aborted) setPending(false);
        }
      }
      return (
        <>
          <IconButton
            ref={popup.trigger}
            name="ellipsis"
            label={text(label)}
            aria-haspopup="menu"
            aria-controls={id}
            disabled={!custom && actions.length === 0}
            onClick={() => {
              if (popup.isOpen()) dismiss();
              else open();
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              open();
            }}
            onKeyDown={(event) => {
              if (
                event.key !== 'ArrowDown' &&
                event.key !== 'ContextMenu' &&
                !(event.shiftKey && event.key === 'F10')
              )
                return;
              event.preventDefault();
              open();
            }}
          />
          <div
            ref={popup.panel}
            id={id}
            className="ui-popover ui-extension-menu"
            popover="auto"
            role="menu"
            aria-label={text(label)}
            onToggle={(event) => {
              if (event.currentTarget.matches(':popover-open')) return;
              opening.current?.abort();
              setCaptured(undefined);
              setPending(false);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Tab') {
                popup.hide();
                return;
              }
              const items = [
                ...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'),
              ];
              const current = items.findIndex((item) => item === document.activeElement);
              const next = optionIndex(event.key, current, items.length);
              if (next === undefined) return;
              event.preventDefault();
              items[next]?.focus();
            }}
          >
            {captured?.actions.map((action) => (
              <Button
                key={action.id}
                role="menuitem"
                variant={action.danger ? 'danger' : 'quiet'}
                disabled={pending || action.disabled}
                onClick={() => void run(action, captured.signal)}
              >
                {action.icon && (
                  <Slot
                    name="contextMenu.icon"
                    signal={captured.signal}
                    entryKey={action.icon.key}
                    owner={{ icon: action.icon }}
                    fallback={<Icon name={action.icon.fallback ?? 'plugin'} />}
                  />
                )}
                {text(action.label)}
              </Button>
            ))}
            {captured && (
              <Slot
                name="contextMenu.content"
                signal={captured.signal}
                entryKey={captured.target.kind}
                owner={{ target: captured.target, dismiss }}
              />
            )}
            {failure !== undefined && <p role="alert">{formatError(failure)}</p>}
          </div>
        </>
      );
    },
    'extension-hosts',
  );
  ctx.miniSlots.registerFactory('contextMenu.button', Menu, {
    scope: 'root',
    slots: {},
    children: {
      'contextMenu.icon': { kind: 'keyed', scope: 'root' },
      'contextMenu.content': { kind: 'keyed', scope: 'root' },
    },
  });
}
