import css from './state-dot.module.css';

export type StateDotState = 'done' | 'warning' | 'ongoing' | 'error' | 'idle';

// CSS restarts after display or motion preference changes. Align only the animation that started.
function align(event: React.AnimationEvent<HTMLSpanElement>) {
  if (event.target !== event.currentTarget) return;
  for (const animation of event.currentTarget.getAnimations()) {
    if (animation instanceof CSSAnimation && animation.animationName === event.animationName)
      animation.startTime = 0;
  }
}

export function StateDot({ state, className }: { state: StateDotState; className?: string }) {
  if (state !== 'ongoing')
    return (
      <span
        className={className ? `${css.dot} ${className}` : css.dot}
        data-state={state}
        aria-hidden="true"
      />
    );
  return (
    <span
      className={[css.spinner, className].filter(Boolean).join(' ')}
      data-state="ongoing"
      aria-hidden="true"
    >
      <span className={css.spinnerTrack} />
      <span className={css.spinnerRotor} onAnimationStart={align}>
        <span className={css.spinnerClip} data-side="left">
          <span className={css.spinnerArc} onAnimationStart={align} />
        </span>
        <span className={css.spinnerClip} data-side="right">
          <span className={css.spinnerArc} onAnimationStart={align} />
        </span>
      </span>
    </span>
  );
}
