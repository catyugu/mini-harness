import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { actionFeedbackMs } from './button-view.tsx';
import { IconButton } from './icon-view.tsx';

type ActionButtonProps = Omit<ComponentProps<typeof IconButton>, 'onClick' | 'disabled'> & {
  successLabel?: string;
  run(): void | Promise<void>;
  signal: AbortSignal;
} & (
    | { failureLabel(error: unknown): string; report?: never }
    | { report(error: unknown): void; failureLabel?: never }
  );

/** Transient action feedback belongs to the button; the owner chooses how to present failures. */
export function ActionButton({
  label,
  successLabel,
  failureLabel,
  report,
  name,
  run,
  signal,
  ...props
}: ActionButtonProps) {
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<'success' | { error: unknown }>();
  const timer = useRef<number>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  let currentLabel = label;
  if (feedback === 'success') currentLabel = successLabel ?? label;
  else if (feedback && failureLabel) currentLabel = failureLabel(feedback.error);
  return (
    <IconButton
      {...props}
      label={currentLabel}
      name={feedback === 'success' ? 'check' : name}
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
          if (report) report(error);
          else setFeedback({ error });
        } finally {
          if (!signal.aborted) setPending(false);
        }
      }}
    />
  );
}
