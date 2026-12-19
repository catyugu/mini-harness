import { useId, type ComponentProps } from 'react';
import { Button } from './button-view.tsx';
import { Input } from './input.tsx';
import css from './config-field.module.css';

export function numberFieldProps<K extends string>(
  name: K,
  { minimum: min, maximum: max }: { minimum: number; maximum: number },
  { text: value, invalid }: { text: string; invalid: boolean },
  edit: (field: K, text: string) => void,
) {
  return {
    name,
    type: 'number' as const,
    min,
    max,
    value,
    invalid,
    onChange: (text: string) => edit(name, text),
  };
}

/** Controlled field; its model owns the draft, validation and persistence. */
export function ConfigField({
  label,
  description,
  value,
  onChange,
  choices,
  overridden = false,
  invalid = false,
  onReset,
  resetLabel,
  ...input
}: Omit<ComponentProps<'input'>, 'value' | 'onChange'> & {
  label: string;
  description?: string;
  value: string;
  onChange(value: string): void;
  choices?: readonly { value: string; label: string }[];
  overridden?: boolean;
  invalid?: boolean;
  onReset?(): void;
  resetLabel?: string;
}) {
  const generated = useId();
  const id = input.id ?? generated;
  return (
    <div className={css.field}>
      <div className={css.head}>
        <label htmlFor={id}>{label}</label>
        {overridden && onReset && (
          <Button
            size="sm"
            disabled={input.disabled}
            onClick={onReset}
            aria-label={resetLabel + ': ' + label}
          >
            {resetLabel}
          </Button>
        )}
      </div>
      {description && <small className={css.description}>{description}</small>}
      {choices ? (
        <select
          id={id}
          name={input.name}
          className={css.select}
          value={value}
          disabled={input.disabled}
          aria-invalid={invalid || undefined}
          onChange={(event) => onChange(event.currentTarget.value)}
        >
          {choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      ) : (
        <Input
          {...input}
          id={id}
          value={value}
          aria-invalid={invalid || undefined}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      )}
    </div>
  );
}
