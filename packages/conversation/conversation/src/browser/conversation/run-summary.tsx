import { useEffect, useState } from 'react';
import { type RunInfo, isRunning } from '@mini-harness/conversation-execution/stream';

const states = {
  queued: 'Queued',
  running: 'Running',
  waiting: 'Waiting',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted. You can continue this conversation. Unconfirmed tools will not rerun.',
};

export function RunSummary({ run, waitingForUser }: { run: RunInfo | undefined; waitingForUser: boolean }) {
  const running = isRunning(run);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  if (!run) return null;

  const waiting = waitingForUser && running;
  const end = run.finishedAt ? Date.parse(run.finishedAt) : now;
  const seconds = Math.max(0, Math.floor((end - Date.parse(run.createdAt)) / 1000));
  const elapsed = seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min ' + (seconds % 60) + ' s';
  return (
    <div
      id="runSummary"
      className="run-summary ui-content-width"
      aria-label="Latest run"
      data-state={waiting ? 'waiting' : run.state}
    >
      <span>{waiting ? 'Waiting for user' : states[run.state]}</span>
      <time>{elapsed}</time>
    </div>
  );
}
