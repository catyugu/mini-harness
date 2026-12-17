import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from './button-view.tsx';
import css from './settings-form.module.css';

export function SettingsForm({
  state,
  onSave,
  onDiscard,
  onRestore,
  labels,
  formatError,
  className,
  children,
}: {
  state: {
    writable: boolean;
    dirty: boolean;
    invalid: boolean;
    saving: boolean;
    saved: boolean;
    reason: unknown;
    error: unknown;
  };
  onSave(): void;
  onDiscard(): void;
  onRestore?(): void;
  labels: { save: string; saved: string; restore: string };
  formatError(error: unknown): string;
  className?: string;
  children: ReactNode;
}) {
  const discard = useRef(onDiscard);
  discard.current = onDiscard;
  useEffect(() => () => discard.current(), []);
  return (
    <form
      className={[css.form, className].filter(Boolean).join(' ')}
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <fieldset className={css.fields} disabled={state.saving || !state.writable}>
        {children}
      </fieldset>
      <div className={css.footer}>
        <Button
          type="submit"
          variant="primary"
          disabled={!state.writable || !state.dirty || state.invalid || state.saving}
        >
          {labels.save}
        </Button>
        {onRestore && (
          <Button disabled={!state.writable || state.saving} onClick={onRestore}>
            {labels.restore}
          </Button>
        )}
      </div>
      {state.reason ? <p className={css.notice}>{formatError(state.reason)}</p> : null}
      {state.error || state.saved ? (
        <p className={state.error ? css.error : css.notice} role="status">
          {state.error ? formatError(state.error) : labels.saved}
        </p>
      ) : null}
    </form>
  );
}
