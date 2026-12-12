import { useState } from 'react';
import { ChoicePicker } from './choice-view.tsx';

export function SelectField<T extends string>({
  signal,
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
  async function select(next: T) {
    if (next === value || pending || signal.aborted) return;
    setPending(true);
    setError(undefined);
    try {
      await save(next);
    } catch (failure) {
      if (!signal.aborted) setError(failure);
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }
  return (
    <div>
      <div className="ui-field ui-field-wide" aria-busy={pending || undefined}>
        <span>
          <strong>{label}</strong>
          {description && <small>{description}</small>}
        </span>
        <ChoicePicker
          signal={signal}
          label={label}
          choices={options}
          value={value}
          disabled={pending || disabled === true}
          variant="secondary"
          onSelect={select}
        />
      </div>
      {reason ? <p className="hint">{formatError(reason)}</p> : null}
      <p className="hint form-error" role="alert">
        {error ? formatError(error) : null}
      </p>
    </div>
  );
}
