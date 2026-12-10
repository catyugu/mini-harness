import { useState } from 'react';

export function SelectField<T extends string>({
  signal,
  name,
  value,
  save,
  label,
  description,
  options,
  disabled,
  reason,
  formatError,
}: {
  signal: AbortSignal;
  name: string;
  value: T;
  save(value: T): Promise<unknown>;
  label: string;
  description?: string;
  options: readonly { value: T; label: string }[];
  disabled?: boolean;
  reason?: unknown;
  formatError(error: unknown): string;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  async function select(next: string) {
    const option = options.find((item) => item.value === next);
    if (!option || option.value === value || pending || signal.aborted) return;
    setPending(true);
    setError(undefined);
    try {
      await save(option.value);
    } catch (failure) {
      if (!signal.aborted) setError(failure);
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }
  return (
    <div>
      <label className="ui-field ui-field-wide">
        <span>
          <strong>{label}</strong>
          {description && <small>{description}</small>}
        </span>
        <select
          name={name}
          aria-label={label}
          value={value}
          disabled={pending || disabled}
          aria-busy={pending || undefined}
          onChange={({ currentTarget }) => void select(currentTarget.value)}
        >
          {options.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {reason ? <p className="hint">{formatError(reason)}</p> : null}
      <p className="hint form-error" role="alert">
        {error ? formatError(error) : null}
      </p>
    </div>
  );
}
