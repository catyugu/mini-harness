import { useEffect, useState } from 'react';
import { isRunning } from '@mini-harness/conversation-execution/stream';
import type { SessionState } from '../session-data/api.ts';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';

function statusLabel(
  state: Readonly<SessionState> | undefined,
  waitingForUser: boolean,
  t: TranslateNS<'conversation'>,
) {
  if (state?.status === 'loading') return t('loadingConversation');
  if (state?.status === 'cancelling') return t('cancelling');
  if (state?.status === 'reconnecting') return t('reconnecting');
  if (waitingForUser) return t('waiting');
  if (state?.run?.state === 'queued') return t('queued');
  if (isRunning(state?.run))
    return [...(state?.records ?? [])].reverse().find((record) => record.activity)?.activity ?? t('thinking');
  return state?.run ? t(state.run.state) : '';
}

export function RunSummary({
  state,
  waitingForUser,
  t,
}: {
  state: Readonly<SessionState> | undefined;
  waitingForUser: boolean;
  t: TranslateNS<'conversation'>;
}) {
  const run = state?.run;
  const running = isRunning(run);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  const label = statusLabel(state, waitingForUser, t);
  if (!label) return null;

  const end = run?.finishedAt ? Date.parse(run.finishedAt) : now;
  const seconds = run ? Math.max(0, Math.floor((end - Date.parse(run.createdAt)) / 1000)) : 0;
  const elapsed =
    seconds < 60
      ? t('seconds', { count: seconds })
      : t('minutesSeconds', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 });
  return (
    <div
      id="runSummary"
      className="run-summary ui-content-width"
      aria-label={t('latestRun')}
      data-state={waitingForUser ? 'waiting' : run?.state}
    >
      <span>{label}</span>
      {run && <time>{elapsed}</time>}
    </div>
  );
}
