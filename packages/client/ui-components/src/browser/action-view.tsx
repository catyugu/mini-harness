import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { actionFeedbackMs, Button } from './button-view.tsx';

type ActionButtonProps = Omit<
  Extract<ComponentProps<typeof Button>, { icon: unknown }>,
  'onClick'
> & {
  successLabel?: string;
  run(): void | Promise<unknown>;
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
  icon,
  run,
  signal,
  disabled,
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
    <Button
      {...props}
      label={currentLabel}
      icon={feedback === 'success' ? 'check' : icon}
      disabled={pending || disabled}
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
