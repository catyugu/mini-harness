import { useEffect, useRef, useState } from 'react';
import type { PluginIcon } from '@mini-harness/plugin-api/descriptor';
import { actionFeedbackMs } from './button-view.tsx';
import { IconButton } from './icon-view.tsx';

/** A button owns only transient click feedback; its owner supplies the action. */
export function ActionButton({
  label,
  successLabel,
  failureLabel,
  icon,
  run,
  signal,
  id,
}: {
  label: string;
  successLabel?: string;
  failureLabel(error: unknown): string;
  icon: PluginIcon;
  run(): void | Promise<void>;
  signal: AbortSignal;
  id?: string;
}) {
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<'success' | { error: unknown }>();
  const timer = useRef<number>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  let currentLabel = label;
  if (feedback === 'success') currentLabel = successLabel ?? label;
  else if (feedback) currentLabel = failureLabel(feedback.error);
  return (
    <IconButton
      label={currentLabel}
      title={currentLabel}
      name={feedback === 'success' ? 'check' : icon}
      className="message-action"
      data-message-action={id}
      disabled={pending}
      onClick={async () => {
        if (signal.aborted) return;
        clearTimeout(timer.current);
        setFeedback(undefined);
        setPending(true);
        try {
          await run();
          if (signal.aborted || successLabel === undefined) return;
          setFeedback('success');
          timer.current = window.setTimeout(() => setFeedback(undefined), actionFeedbackMs);
        } catch (error) {
          if (signal.aborted) return;
          setFeedback({ error });
        } finally {
          if (!signal.aborted) setPending(false);
        }
      }}
    />
  );
}
