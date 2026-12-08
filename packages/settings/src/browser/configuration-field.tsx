import { useState, useSyncExternalStore } from 'react';
import type { BrowserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';

export function useSettingsField<K extends string, C extends Record<K, string>>(
  configuration: BrowserPluginSettings<C>,
  signal: AbortSignal,
  field: K,
) {
  const value = useSyncExternalStore(configuration.subscribe, () => configuration.get()[field]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function set(next: C[K]) {
    if (next === value || pending || signal.aborted) return;
    setPending(true);
    setError('');
    try {
      const patch: Partial<C> = {};
      patch[field] = next;
      await configuration.patch(patch);
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }
  return { value, set, pending, error };
}

export function SettingsSelect<K extends string, C extends Record<K, string>>({
  configuration,
  signal,
  field,
  label,
  description,
  options,
}: {
  configuration: BrowserPluginSettings<C>;
  signal: AbortSignal;
  field: K;
  label: string;
  description?: string;
  options: readonly { value: C[K]; label: string }[];
}) {
  const { value, set, pending, error } = useSettingsField(configuration, signal, field);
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
          onChange={({ currentTarget }) => {
            const option = options.find(({ value }) => value === currentTarget.value);
            if (option) void set(option.value);
          }}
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
