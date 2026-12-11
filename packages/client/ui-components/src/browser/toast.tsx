import { useEffect, useRef, type CSSProperties } from 'react';
import { Button } from './button-view.tsx';
import { Icon } from './icon-view.tsx';

/** One display lifetime. Updating copy or callbacks does not restart its hold. */
export function Toast({
  message,
  tone = 'plain',
  holdMs = 4000,
  actions,
  onDone,
}: {
  message: string;
  tone?: 'plain' | 'warning' | 'success';
  holdMs?: number | undefined;
  actions?: readonly { label: string; onClick(): void }[] | undefined;
  onDone(): void;
}) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const timer = setTimeout(() => done.current(), holdMs + 300);
    return () => clearTimeout(timer);
  }, [holdMs]);
  return (
    <div
      className="ui-toast"
      role={tone === 'warning' ? 'alert' : 'status'}
      data-tone={tone}
      style={{ '--toast-hold': holdMs + 'ms' } as CSSProperties}
    >
      {tone !== 'plain' && <Icon name={tone === 'success' ? 'check' : 'warning'} />}
      <span>{message}</span>
      {actions?.map(({ label, onClick }, index) => (
        <Button key={index} variant="quiet" onClick={onClick}>
          {label}
        </Button>
      ))}
    </div>
  );
}
