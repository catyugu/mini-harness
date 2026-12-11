import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icon-view.tsx';
import { usePopover } from './use-popover.ts';
import type { FloatingOptions } from './popover.ts';

const placement: FloatingOptions = { maxHeight: 320 };

/** Returns the next enabled option's position; callers supply their enabled sequence. */
export function optionIndex(key: string, current: number, count: number) {
  if (!count) return;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown') return (current + 1) % count;
  if (key === 'ArrowUp') return current < 0 ? count - 1 : (current + count - 1) % count;
}

type Selection<T> = { value: T; onChange(value: T): void } | { defaultValue: T; onChange?(value: T): void };

export function Select<T extends string | null>(
  props: Selection<T> & {
    label: string;
    options: readonly { value: T; label: string; disabled?: boolean }[];
    signal: AbortSignal;
    name?: string;
    id?: string;
    disabled?: boolean;
    busy?: boolean;
    autoFocus?: boolean;
    variant?: 'field' | 'quiet';
    children?: ReactNode;
  },
) {
  const { label, options, signal, name, id, disabled, busy, autoFocus, variant = 'field', children } = props;
  const listId = useId();
  const [local, setLocal] = useState(() => ('value' in props ? props.value : props.defaultValue));
  const value = 'value' in props ? props.value : local;
  const { trigger, panel, show, hide, isOpen } = usePopover<HTMLSpanElement>(signal, placement);
  const enabled = options.filter((option) => !option.disabled);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const search = useRef({ text: '', time: 0 });
  const selected = options.find((option) => option.value === value);

  useLayoutEffect(() => {
    if (trigger.current?.matches(':disabled')) hide();
  });

  function open(edge?: 'first' | 'last') {
    show();
    let index =
      edge === 'first'
        ? 0
        : edge === 'last'
          ? enabled.length - 1
          : enabled.findIndex((option) => option.value === value);
    if (index < 0) index = 0;
    buttons.current[index]?.focus({ preventScroll: true });
    buttons.current[index]?.scrollIntoView({ block: 'nearest' });
  }

  function choose(next: T) {
    hide();
    trigger.current?.focus({ preventScroll: true });
    if (signal.aborted || trigger.current?.matches(':disabled')) return;
    if (!('value' in props)) setLocal(next);
    props.onChange?.(next);
  }

  return (
    <span className="ui-select" data-variant={variant}>
      {name && <input type="hidden" name={name} value={value ?? ''} disabled={disabled || busy} />}
      <button
        ref={trigger}
        id={id}
        type="button"
        role="combobox"
        className="ui-select-trigger"
        disabled={disabled || busy}
        aria-busy={busy || undefined}
        aria-label={label}
        aria-haspopup="listbox"
        aria-controls={listId}
        aria-expanded={false}
        autoFocus={autoFocus}
        onClick={() => (isOpen() ? hide() : open())}
        onKeyDown={(event) => {
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          open(event.key === 'ArrowUp' || event.key === 'End' ? 'last' : 'first');
        }}
      >
        <span className="ui-truncate">{children ?? selected?.label ?? label}</span>
        <Icon name="chevron" />
      </button>
      <span
        ref={panel}
        id={listId}
        className="ui-popover ui-options"
        popover="auto"
        role="listbox"
        aria-label={label}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Tab') {
            hide();
            trigger.current?.focus({ preventScroll: true });
            return;
          }
          const current = buttons.current.findIndex((button) => button === document.activeElement);
          let next = optionIndex(event.key, current, enabled.length);
          if (
            event.key.length === 1 &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            event.key !== ' '
          ) {
            const time = performance.now();
            let text = event.key.toLocaleLowerCase();
            if (time - search.current.time < 700) text = search.current.text + text;
            search.current = { text, time };
            next = enabled.findIndex((option) => option.label.toLocaleLowerCase().startsWith(text));
          }
          if (next === undefined || next < 0) return;
          event.preventDefault();
          buttons.current[next]?.focus({ preventScroll: true });
          buttons.current[next]?.scrollIntoView({ block: 'nearest' });
        }}
      >
        {options.map((option) => (
          <button
            key={option.value ?? ''}
            ref={(button) => {
              const index = enabled.indexOf(option);
              if (index >= 0) buttons.current[index] = button;
            }}
            type="button"
            role="option"
            tabIndex={-1}
            className="ui-option"
            disabled={option.disabled}
            aria-selected={option.value === value}
            onClick={() => choose(option.value)}
          >
            {option.label}
          </button>
        ))}
      </span>
    </span>
  );
}
