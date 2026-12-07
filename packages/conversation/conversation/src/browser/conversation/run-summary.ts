import { type RunInfo, isRunning } from '@mini-harness/conversation-execution/stream';
import { required } from '@mini-harness/ui-primitives/primitives';

export function createRunSummary(root: HTMLElement, onDispose: (cleanup: () => void) => void) {
  const status = required(root.querySelector('span'));
  const elapsed = required(root.querySelector('time'));
  const states = {
    queued: 'Queued',
    running: 'Running',
    waiting: 'Waiting',
    completed: 'Completed',
    failed: 'Failed',
    cancelled: 'Cancelled',
    interrupted: 'Interrupted. You can continue this conversation. Unconfirmed tools will not rerun.',
  };
  let current: RunInfo | undefined;

  function renderElapsed() {
    if (!current) return;
    const end = current.finishedAt ? Date.parse(current.finishedAt) : Date.now();
    const seconds = Math.max(0, Math.floor((end - Date.parse(current.createdAt)) / 1000));
    elapsed.textContent =
      seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min ' + (seconds % 60) + ' s';
  }

  const timer = setInterval(() => {
    if (isRunning(current)) renderElapsed();
  }, 1000);
  onDispose(() => clearInterval(timer));

  return (run: RunInfo | undefined, waitingForUser: boolean) => {
    const changed = current !== run;
    current = run;
    root.hidden = !run;
    if (!run) return;
    const waiting = waitingForUser && isRunning(run);
    root.dataset.state = waiting ? 'waiting' : run.state;
    const label = waiting ? 'Waiting for user' : states[run.state];
    if (status.textContent !== label) status.textContent = label;
    if (changed) renderElapsed();
  };
}
