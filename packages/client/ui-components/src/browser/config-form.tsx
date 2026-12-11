import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from './button-view.tsx';

/** A form's baseline belongs to its draft, not to the latest remote mirror. */
interface ConfigurationDraft<T> {
  readonly config: Readonly<T>;
  readonly version: string;
}

type DraftValue = string | boolean;

/**
 * Typed values outlive the view: a form that unmounts (a page switch) restores them for the
 * same baseline version instead of resetting to the remote mirror.
 */
const drafts = new Map<string, ReadonlyMap<string, DraftValue>>();

function readValues(form: HTMLFormElement) {
  const values = new Map<string, DraftValue>();
  for (const field of Array.from(form.elements)) {
    if (!(field instanceof HTMLElement) || !field.getAttribute('name')) continue;
    if (field instanceof HTMLInputElement) {
      if (field.type === 'checkbox') values.set(field.name, field.checked);
      else if (field.type === 'radio') {
        if (field.checked) values.set(field.name, field.value);
      } else values.set(field.name, field.value);
    } else if (field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)
      values.set(field.name, field.value);
  }
  return values;
}

function writeValues(form: HTMLFormElement, values: ReadonlyMap<string, DraftValue>) {
  for (const [name, value] of values) {
    const field = form.elements.namedItem(name);
    if (field instanceof HTMLInputElement) {
      if (field.type === 'checkbox') field.checked = value === true;
      else if (field.type === 'radio') field.checked = field.value === value;
      else if (typeof value === 'string') field.value = value;
    } else if (
      (field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement) &&
      typeof value === 'string'
    )
      field.value = value;
  }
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
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ error?: unknown }>();
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    const values = drafts.get(draft.version);
    if (values && form.current) writeValues(form.current, values);
  }, [draft.version]);
  async function submit(operation: () => Promise<ConfigurationDraft<T>>) {
    if (signal.aborted || saving || disabled) return;
    setSaving(true);
    setFeedback(undefined);
    try {
      const next = await operation();
      if (!signal.aborted) {
        drafts.delete(draft.version);
        setDraft(next);
        accepted?.(next.config);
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
      ref={form}
      className={className ? 'ui-stack ' + className : 'ui-stack'}
      onChange={(event) => drafts.set(draft.version, readValues(event.currentTarget))}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        void submit(() => save(data, draft.version));
      }}
    >
      <fieldset key={draft.version} className="ui-contents" disabled={saving || disabled}>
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
