import { useState, type ReactNode } from 'react';
import { Button } from './button-view.tsx';

export function ConfigurationForm({
  className,
  signal,
  save,
  children,
}: {
  className?: string;
  signal: AbortSignal;
  save(data: FormData): Promise<unknown>;
  children: ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: true }>();
  return (
    <form
      className={className ? 'ui-stack ' + className : 'ui-stack'}
      onSubmit={async (event) => {
        event.preventDefault();
        if (signal.aborted || saving) return;
        const data = new FormData(event.currentTarget);
        setSaving(true);
        setFeedback(undefined);
        try {
          await save(data);
          if (!signal.aborted) setFeedback({ text: 'Saved.' });
        } catch (error) {
          if (!signal.aborted)
            setFeedback({ text: error instanceof Error ? error.message : String(error), error: true });
        } finally {
          if (!signal.aborted) setSaving(false);
        }
      }}
    >
      {children}
      <Button type="submit" variant="primary" disabled={saving}>
        Save configuration
      </Button>
      <p className={feedback?.error ? 'hint form-error' : 'hint'} role="status" hidden={!feedback}>
        {feedback?.text}
      </p>
    </form>
  );
}
