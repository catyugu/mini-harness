import { useEffect, useState } from 'react';
import { type RunInfo, isRunning } from '@mini-harness/conversation-execution/stream';

import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';

export function RunSummary({
  run,
  waitingForUser,
  t,
}: {
  run: RunInfo | undefined;
  waitingForUser: boolean;
  t: TranslateNS<'conversation'>;
}) {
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
  const elapsed =
    seconds < 60
      ? t('seconds', { count: seconds })
      : t('minutesSeconds', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 });
  return (
    <div
      id="runSummary"
      className="run-summary ui-content-width"
      aria-label={t('latestRun')}
      data-state={waiting ? 'waiting' : run.state}
    >
      <span>{waiting ? t('waiting') : t(run.state)}</span>
      <time>{elapsed}</time>
    </div>
  );
}
