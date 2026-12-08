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

function Elapsed({ run }: { run: RunInfo }) {
  const [now, setNow] = useState(Date.now);
  const running = isRunning(run);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const end = run.finishedAt ? Date.parse(run.finishedAt) : Math.max(now, Date.parse(run.createdAt));
  const seconds = Math.max(0, Math.floor((end - Date.parse(run.createdAt)) / 1000));
  return (
    <time>{seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min ' + (seconds % 60) + ' s'}</time>
  );
}

export function RunSummary({ run, waitingForUser }: { run: RunInfo | undefined; waitingForUser: boolean }) {
  const waiting = waitingForUser && isRunning(run);
  return (
    <div
      id="runSummary"
      className="run-summary ui-content-width"
      aria-label="Latest run"
      hidden={!run}
      data-state={waiting ? 'waiting' : run?.state}
    >
      {run && (
        <>
          <span>{waiting ? 'Waiting for user' : states[run.state]}</span>
          <Elapsed key={run.id} run={run} />
        </>
      )}
    </div>
  );
}
