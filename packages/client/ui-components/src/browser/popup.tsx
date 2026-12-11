import {
  useId,
  useLayoutEffect,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import type { FloatingOptions } from './popover.ts';
import { usePopover } from './use-popover.ts';
import { OptionList } from './options.tsx';

export interface PopupOpening {
  signal: AbortSignal;
  close(): void;
  edge?: 'first' | 'last' | undefined;
}
type TriggerProps = ButtonHTMLAttributes<HTMLButtonElement> & { ref: RefObject<HTMLButtonElement | null> };
type PopupControl =
  | { trigger(props: TriggerProps): ReactNode; anchorRef?: never; open?: never; onClose?: never }
  | { anchorRef: RefObject<HTMLElement | null>; open: boolean; onClose(): void; trigger?: never };
export type PopupProps = PopupControl & {
  signal: AbortSignal;
  label: string;
  placement?: FloatingOptions;
  className?: string;
  children(opening: PopupOpening): ReactNode;
  role?: 'menu' | 'listbox' | 'dialog' | 'region';
};
const placement = {};

/** A native anchored surface; closed surfaces contain no contributed views. */
export function Popup({
  signal,
  label,
  placement: position = placement,
  className = '',
  children,
  role = 'dialog',
  ...control
}: PopupProps) {
  const popup = usePopover(signal, position, control.anchorRef, control.onClose);
  const id = useId();
  useLayoutEffect(() => {
    if (control.open === undefined) return;
    if (control.open) popup.show();
    else popup.hide();
  }, [control.open, signal]);
  function openKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (
      !['ArrowDown', 'ArrowUp', 'Home', 'End', 'ContextMenu'].includes(event.key) &&
      !(event.shiftKey && event.key === 'F10')
    )
      return;
    event.preventDefault();
    popup.show(event.key === 'ArrowUp' || event.key === 'End' ? 'last' : 'first');
  }
  return (
    <>
      {control.trigger?.({
        ref: popup.trigger,
        'aria-haspopup': role === 'region' ? 'dialog' : role,
        'aria-controls': id,
        'aria-expanded': !!popup.opening,
        onClick: () => {
          if (popup.isOpen()) popup.close();
          else popup.show();
        },
        onContextMenu: (event) => {
          event.preventDefault();
          popup.show();
        },
        onKeyDown: openKey,
      })}
      <div
        ref={popup.panel}
        id={id}
        className={'ui-popover ' + className}
        popover="auto"
        role={role}
        aria-label={label}
        onBlur={(event) => {
          if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget))
            popup.hide();
        }}
      >
        {popup.opening && !popup.opening.signal.aborted && (
          <Opening
            key={popup.opening.id}
            signal={popup.opening.signal}
            edge={popup.opening.edge}
            close={popup.close}
            render={children}
          />
        )}
      </div>
    </>
  );
}
function Opening({ signal, close, edge, render }: PopupOpening & { render: PopupProps['children'] }) {
  return render({ signal, close, edge });
}

/** Component menu rows share the enabled-option keyboard walk with data options. */
export function Menu(props: PopupProps) {
  return (
    <Popup {...props} role="menu">
      {(opening) => (
        <OptionList
          label={props.label}
          role="presentation"
          className="ui-menu"
          focus="direct"
          initial={opening.edge}
          onDismiss={opening.close}
        >
          {props.children(opening)}
        </OptionList>
      )}
    </Popup>
  );
}
