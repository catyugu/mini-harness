import { useState, type ReactNode } from 'react';
import { Button } from './button-view.tsx';

/** A form's baseline belongs to its draft, not to the latest remote mirror. */
interface ConfigurationDraft<T> {
  readonly config: Readonly<T>;
  readonly version: string;
}

export function ConfigurationForm<T>({
  className,
  signal,
  save,
  restore,
  snapshot,
  accepted,
  disabled,
  reason,
  formatError,
  labels,
  children,
}: {
  className?: string;
  signal: AbortSignal;
  snapshot: ConfigurationDraft<T>;
  save(data: FormData, version: string): Promise<ConfigurationDraft<T>>;
  restore?(version: string): Promise<ConfigurationDraft<T>>;
  accepted?(config: Readonly<T>): void;
  disabled?: boolean;
  reason?: unknown;
  formatError(error: unknown): string;
  labels: { save: string; saved: string; restore: string };
  children(config: Readonly<T>): ReactNode;
}) {
  const [draft, setDraft] = useState(snapshot);
  const [generation, setGeneration] = useState(0);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ error?: unknown }>();
  async function submit(operation: () => Promise<ConfigurationDraft<T>>) {
    if (signal.aborted || saving || disabled) return;
    setSaving(true);
    setFeedback(undefined);
    try {
      const next = await operation();
      if (!signal.aborted) {
        setDraft(next);
        accepted?.(next.config);
        setGeneration((value) => value + 1);
        setFeedback({});
      }
    } catch (error) {
      if (!signal.aborted) setFeedback({ error });
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }
  let message = feedback ? labels.saved : '';
  if (feedback?.error) message = formatError(feedback.error);
  return (
    <form
      className={className ? 'ui-stack ' + className : 'ui-stack'}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        void submit(() => save(data, draft.version));
      }}
    >
      <fieldset key={generation} className="ui-contents" disabled={saving || disabled}>
        {children(draft.config)}
      </fieldset>
      <div className="ui-actions">
        <Button type="submit" variant="primary" disabled={saving || disabled}>
          {labels.save}
        </Button>
        {restore && (
          <Button disabled={saving || disabled} onClick={() => void submit(() => restore(draft.version))}>
            {labels.restore}
          </Button>
        )}
      </div>
      {reason ? <p className="hint">{formatError(reason)}</p> : null}
      <p className={feedback?.error ? 'hint form-error' : 'hint'} role="status" hidden={!feedback}>
        {message}
      </p>
    </form>
  );
}
