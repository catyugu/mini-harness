import css from './state-dot.module.css';

export type StateDotState = 'done' | 'warning' | 'ongoing' | 'error' | 'idle';

export function StateDot({ state, className }: { state: StateDotState; className?: string }) {
  return (
    <span
      className={className ? `${css.dot} ${className}` : css.dot}
      data-state={state}
      aria-hidden="true"
    />
  );
}
