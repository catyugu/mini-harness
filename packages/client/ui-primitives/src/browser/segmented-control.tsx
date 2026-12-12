import { useEffect, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import css from './segmented-control.module.css';

interface Segment<Value extends string> {
  value: Value;
  label: string;
  disabled?: boolean;
  title?: string;
}

/** The owner keeps both the selected mode and its panels; the indicator needs no DOM measurement. */
export function SegmentedControl<Value extends string>({
  id,
  value,
  options,
  onChange,
  label,
  disabled = false,
  className,
}: {
  id: string;
  value: Value;
  options: readonly Segment<Value>[];
  onChange(value: Value): void;
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const selected = options.findIndex((option) => option.value === value);
  useEffect(() => {
    if (!list.current?.contains(document.activeElement)) return;
    list.current.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
  }, [value]);

  function move(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.nativeEvent.isComposing || disabled) return;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const enabled = options.filter((option) => !option.disabled);
    let next: Segment<Value> | undefined;
    if (event.key === 'Home') next = enabled[0];
    else if (event.key === 'End') next = enabled.at(-1);
    else {
      const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
      for (let offset = 1; offset < options.length; offset++) {
        const option =
          options[(((selected + step * offset) % options.length) + options.length) % options.length];
        if (option && !option.disabled) {
          next = option;
          break;
        }
      }
    }
    if (next && next.value !== value) onChange(next.value);
  }

  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      className={[css.control, className].filter(Boolean).join(' ')}
      style={{ '--segment-count': options.length, '--segment-index': selected } as CSSProperties}
    >
      <span aria-hidden="true" className={css.indicator} />
      {options.map((option) => (
        <button
          key={option.value}
          id={`${id}-${option.value}`}
          type="button"
          role="tab"
          aria-selected={option.value === value}
          aria-controls={`${id}-${option.value}-panel`}
          tabIndex={option.value === value ? 0 : -1}
          disabled={disabled || option.disabled}
          title={option.title}
          className={css.tab}
          onClick={() => {
            if (option.value !== value) onChange(option.value);
          }}
          onKeyDown={move}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
