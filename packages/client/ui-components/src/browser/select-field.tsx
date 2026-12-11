import { useState } from 'react';
import { Select } from './select.tsx';
import { Field } from './field.tsx';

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
      <Field label={label} {...(description === undefined ? {} : { description })} layout="wide">
        <Select
          signal={signal}
          name={name}
          label={label}
          value={value}
          options={options}
          disabled={Boolean(disabled)}
          busy={pending}
          onChange={(value) => void select(value)}
        />
      </Field>
      {reason ? <p className="hint">{formatError(reason)}</p> : null}
      <p className="hint form-error" role="alert">
        {error ? formatError(error) : null}
      </p>
    </div>
  );
}
