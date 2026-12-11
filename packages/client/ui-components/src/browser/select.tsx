import { useState, type ReactNode } from 'react';
import { Icon } from './icon-view.tsx';
import { Popup } from './popup.tsx';
import { OptionList } from './options.tsx';

const placement = { maxHeight: 320 };
type Selection<T> = { value: T; onChange(value: T): void } | { defaultValue: T; onChange?(value: T): void };

export function Select<T extends string | null>(
  props: Selection<T> & {
    label: string;
    'aria-label'?: string;
    'aria-describedby'?: string;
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
  const [local, setLocal] = useState(() => ('value' in props ? props.value : props.defaultValue));
  const value = 'value' in props ? props.value : local;
  const selected = options.find((option) => option.value === value);
  const key = (value: T) => JSON.stringify(value);
  return (
    <div className="ui-select" data-variant={variant}>
      {name && <input type="hidden" name={name} value={value ?? ''} disabled={disabled || busy} />}
      <Popup
        signal={signal}
        label={label}
        placement={placement}
        className="ui-options"
        role="listbox"
        trigger={(trigger) => (
          <button
            {...trigger}
            id={id}
            type="button"
            role="combobox"
            className="ui-select-trigger"
            disabled={disabled || busy}
            aria-busy={busy || undefined}
            aria-label={props['aria-label'] ?? label}
            aria-describedby={props['aria-describedby']}
            autoFocus={autoFocus}
          >
            <span className="ui-truncate">{children ?? selected?.label ?? label}</span>
            <Icon name="chevron" />
          </button>
        )}
      >
        {({ close, edge }) => (
          <OptionList
            label={label}
            role="presentation"
            focus="direct"
            active={key(value)}
            selected={key(value)}
            initial={edge}
            onDismiss={close}
            items={options.map((option) => ({ ...option, id: key(option.value) }))}
            onSelect={(id) => {
              close();
              if (signal.aborted || disabled || busy) return;
              const option = options.find((option) => key(option.value) === id);
              if (!option || option.disabled) return;
              if (!('value' in props)) setLocal(option.value);
              props.onChange?.(option.value);
            }}
          />
        )}
      </Popup>
    </div>
  );
}
