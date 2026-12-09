import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Button } from './button-view.tsx';
import { Icon } from './icon-view.tsx';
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
}: {
  label: string;
  choices: readonly { value: T; label: string }[];
  value: T | undefined;
  onSelect(value: T): void;
  signal: AbortSignal;
  triggerContent?: ReactNode;
}) {
  const id = useId();
  const { trigger, panel, isOpen, show, hide } = usePopover(signal, placement);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const index = choices.findIndex((choice) => choice.value === value);
  const text = value === undefined ? 'Unavailable' : (choices[index]?.label ?? label);
  const title = label + ': ' + text;
  const hidden = choices.length === 0;
  const disabled = value === undefined;
  function focusSelection() {
    buttons.current[Math.max(0, index)]?.focus();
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
      <div
        ref={panel}
        className="ui-popover ui-choice-list"
        id={id}
        popover="auto"
        role="listbox"
        aria-label={label}
        onKeyDown={(event) => {
          if (!choices.length) return;
          const current = buttons.current.findIndex((button) => button === document.activeElement);
          const last = choices.length - 1;
          let next: number;
          switch (event.key) {
            case 'ArrowDown':
              next = (current + 1) % choices.length;
              break;
            case 'ArrowUp':
              next = current <= 0 ? last : current - 1;
              break;
            case 'Home':
              next = 0;
              break;
            case 'End':
              next = last;
              break;
            default:
              return;
          }
          event.preventDefault();
          buttons.current[next]?.focus();
        }}
      >
        {choices.map((item, i) => (
          <button
            type="button"
            tabIndex={-1}
            key={item.value ?? ''}
            ref={(button) => {
              buttons.current[i] = button;
            }}
            className="ui-option"
            role="option"
            aria-selected={i === index}
            onClick={() => {
              hide();
              if (!signal.aborted) onSelect(item.value);
              trigger.current?.focus({ preventScroll: true });
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}
