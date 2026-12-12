import { useLayoutEffect, useRef } from 'react';
import { OngoingLoaderClock } from './ongoing-loader-clock.ts';
import css from './state-dot.module.css';

export type StateDotState = 'done' | 'warning' | 'ongoing' | 'error' | 'idle';

function OngoingLoader({ className }: { className?: string }) {
  const root = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const clock = new OngoingLoaderClock(root.current!);
    clock.start();
    return () => clock.stop();
  }, []);
  return (
    <span
      ref={root}
      className={[css.spinner, className].filter(Boolean).join(' ')}
      data-state="ongoing"
      aria-hidden="true"
    >
      <span className={css.spinnerTrack} />
      <span className={css.spinnerRotor}>
        <span className={css.spinnerClip} data-side="left">
          <span className={css.spinnerArc} />
        </span>
        <span className={css.spinnerClip} data-side="right">
          <span className={css.spinnerArc} />
        </span>
      </span>
    </span>
  );
}

export function StateDot({ state, className }: { state: StateDotState; className?: string }) {
  if (state === 'ongoing') return <OngoingLoader {...(className ? { className } : {})} />;
  return (
    <span className={className ? `${css.dot} ${className}` : css.dot} data-state={state} aria-hidden="true" />
  );
}
