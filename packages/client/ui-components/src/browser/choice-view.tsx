import { useId, useLayoutEffect, type KeyboardEvent, type ReactNode } from 'react';
import { Button } from './button-view.tsx';
import { Icon } from './icon-view.tsx';
import { Menu, MenuItemButton } from './menu-view.tsx';
import { usePopover } from './use-popover.ts';
import type { FloatingOptions } from './popover.ts';

const placement: FloatingOptions = { width: 180, maxHeight: 320, align: 'end', prefer: 'above' };

export function ChoicePicker<T extends string | null>({
  label,
  choices,
  value,
  onSelect,
  signal,
  triggerContent,
  unavailableLabel,
}: {
  label: string;
  choices: readonly { value: T; label: string }[];
  value: T | undefined;
  onSelect(value: T): void;
  signal: AbortSignal;
  triggerContent?: ReactNode;
  unavailableLabel: string;
}) {
  const id = useId();
  const { trigger, panel, isOpen, show, hide } = usePopover(signal, placement);
  const index = choices.findIndex((choice) => choice.value === value);
  const text = value === undefined ? unavailableLabel : (choices[index]?.label ?? label);
  const title = label + ': ' + text;
  const hidden = choices.length === 0;
  const disabled = value === undefined;
  function focusSelection() {
    const selected = panel.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    (selected ?? panel.current?.querySelector<HTMLButtonElement>('[role="option"]'))?.focus();
  }
  function open() {
    show();
    focusSelection();
  }
  useLayoutEffect(() => {
    if (hidden || disabled) hide();
    else if (isOpen()) focusSelection();
  }, [hidden, disabled, index, value]);

  const triggerEvents = {
    ref: trigger,
    title,
    disabled,
    'aria-label': title,
    'aria-haspopup': 'listbox' as const,
    'aria-controls': id,
    onClick: () => (isOpen() ? hide() : open()),
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      open();
    },
  };
  return (
    <div className="ui-row" hidden={hidden}>
      {triggerContent === undefined ? (
        <Button variant="quiet" className="ui-choice-trigger" {...triggerEvents}>
          {text}
          <Icon name="chevron" />
        </Button>
      ) : (
        <button className="icon-button" type="button" {...triggerEvents}>
          {triggerContent}
        </button>
      )}
      <Menu
        ref={panel}
        id={id}
        role="listbox"
        aria-label={label}
      >
        {choices.map((item, i) => (
          <MenuItemButton
            key={item.value ?? ''}
            role="option"
            aria-selected={i === index}
            onClick={() => {
              hide();
              if (!signal.aborted) onSelect(item.value);
              trigger.current?.focus({ preventScroll: true });
            }}
          >
            {item.label}
          </MenuItemButton>
        ))}
      </Menu>
    </div>
  );
}
