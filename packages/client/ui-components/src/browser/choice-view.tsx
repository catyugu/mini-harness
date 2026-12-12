import { useId, useLayoutEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Button } from './button-view.tsx';
import { Icon } from './icon-view.tsx';
import { Menu, MenuItemButton } from './menu-view.tsx';
import { usePopover } from './use-popover.ts';
import type { FloatingOptions } from './popover.ts';

const placement: FloatingOptions = { width: 180, maxHeight: 320, align: 'end', prefer: 'above' };
const detailedPlacement: FloatingOptions = { ...placement, width: 290 };
const fieldPlacement: FloatingOptions = { width: 290, maxHeight: 320, align: 'start' };

export function ChoicePicker<T extends string | null>({
  label,
  choices,
  value,
  onSelect,
  signal,
  triggerContent,
  unavailableLabel = label,
  triggerLabel,
  title,
  disabled = false,
  autoFocus,
  variant = 'quiet',
}: {
  label: string;
  choices: readonly { value: T; label: string; description?: string; disabled?: boolean }[];
  value: T | undefined;
  onSelect(value: T): void;
  signal: AbortSignal;
  triggerContent?: ReactNode;
  unavailableLabel?: string;
  triggerLabel?: string;
  title?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  variant?: 'quiet' | 'secondary';
}) {
  const id = useId();
  const options = variant === 'secondary' ? fieldPlacement : placement;
  const { trigger, panel, isOpen, show, hide } = usePopover(
    signal,
    choices.some(({ description }) => description !== undefined) ? detailedPlacement : options,
  );
  const index = choices.findIndex((choice) => choice.value === value);
  const text = value === undefined ? unavailableLabel : (choices[index]?.label ?? label);
  const accessibleLabel = triggerLabel ?? label + ': ' + text;
  const hidden = choices.length === 0;
  const unavailable = disabled || value === undefined;
  function focusSelection() {
    const selected = panel.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    (selected ?? panel.current?.querySelector<HTMLButtonElement>('[role="option"]'))?.focus();
  }
  function open() {
    show();
    focusSelection();
  }
  useLayoutEffect(() => {
    if (hidden || unavailable) hide();
    else if (isOpen()) focusSelection();
  }, [hidden, unavailable, index, value]);

  const triggerEvents = {
    ref: trigger,
    autoFocus,
    title: title ?? accessibleLabel,
    disabled: unavailable,
    'aria-label': accessibleLabel,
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
        <Button variant={variant} className="ui-choice-trigger" {...triggerEvents}>
          <span className="ui-truncate">{text}</span>
          <Icon name="chevron" />
        </Button>
      ) : (
        <Button variant="toolbar" {...triggerEvents}>
          {triggerContent}
        </Button>
      )}
      <Menu ref={panel} id={id} role="listbox" aria-label={label}>
        {choices.map((item, i) => (
          <MenuItemButton
            key={item.value ?? ''}
            role="option"
            aria-selected={i === index}
            aria-disabled={item.disabled || undefined}
            onClick={() => {
              if (item.disabled) return;
              hide();
              if (!signal.aborted) onSelect(item.value);
              trigger.current?.focus({ preventScroll: true });
            }}
          >
            {item.description === undefined ? (
              item.label
            ) : (
              <span className="ui-menu-label">
                <strong>{item.label}</strong>
                <small>{item.description}</small>
              </span>
            )}
          </MenuItemButton>
        ))}
      </Menu>
    </div>
  );
}

/** A staged choice belongs to the mounted form draft and is submitted through FormData. */
export function DraftChoiceField({
  name,
  label,
  defaultValue,
  choices,
  signal,
}: {
  name: string;
  label: string;
  defaultValue: string;
  choices: readonly { value: string; label: string }[];
  signal: AbortSignal;
}) {
  const [value, setValue] = useState(defaultValue);
  return (
    <div className="ui-field">
      <span>{label}</span>
      <input type="hidden" name={name} value={value} />
      <ChoicePicker<string>
        signal={signal}
        label={label}
        value={value}
        choices={choices}
        variant="secondary"
        onSelect={setValue}
      />
    </div>
  );
}
