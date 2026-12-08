import { useCallback, useState, useSyncExternalStore } from 'react';
import type { SettingsContext } from './api.ts';

export function useSettingsField({ configuration, signal }: SettingsContext, field: string) {
  const subscribe = useCallback(
    (listener: () => void) => {
      const lifetime = new AbortController();
      configuration.onUpdate(listener, AbortSignal.any([signal, lifetime.signal]));
      return () => lifetime.abort();
    },
    [configuration, signal],
  );
  const value = useSyncExternalStore(subscribe, () => configuration.get<string>(field));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function set(next: string) {
    if (next === value || pending || signal.aborted) return;
    setPending(true);
    setError('');
    try {
      await configuration.patch({ [field]: next });
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }
  return { value, set, pending, error };
}

export function SettingsSelect({
  context,
  field,
  label,
  description,
  options,
}: {
  context: SettingsContext;
  field: string;
  label: string;
  description?: string;
  options: readonly { value: string; label: string }[];
}) {
  const { value, set, pending, error } = useSettingsField(context, field);
  return (
    <div>
      <label className="ui-field ui-field-wide">
        <span>
          <strong>{label}</strong>
          {description && <small>{description}</small>}
        </span>
        <select
          name={field}
          aria-label={label}
          value={value}
          disabled={pending}
          aria-busy={pending || undefined}
          onChange={({ currentTarget }) => void set(currentTarget.value)}
        >
          {options.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p className="hint form-error" role="alert">
        {error}
      </p>
    </div>
  );
}
