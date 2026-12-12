export type StateDotState = 'done' | 'warning' | 'ongoing' | 'error' | 'idle';

export function StateDot({ state, className }: { state: StateDotState; className?: string }) {
  return (
    <span
      className={className ? `ui-state-dot ${className}` : 'ui-state-dot'}
      data-state={state}
      aria-hidden="true"
    />
  );
}
