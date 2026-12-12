import css from '../style.module.css';
import { useEffect, useState } from 'react';
import { isRunning } from '@mini-harness/conversation/stream';
import type { SessionState } from '../session-data/api.ts';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';

function statusLabel(
  state: Readonly<SessionState> | undefined,
  waitingForUser: boolean,
  t: TranslateNS<'conversation'>,
) {
  if (state?.connection === 'loading') return t('loadingConversation');
  if (state?.operation === 'cancel') return t('cancelling');
  if (state?.connection === 'reconnecting') return t('reconnecting');
  if (waitingForUser) return t('waiting');
  if (state?.data?.run?.state === 'queued') return t('queued');
  if (isRunning(state?.data?.run))
    return (
      [...(state?.data?.records ?? [])].reverse().find((record) => record.activity)?.activity ?? t('thinking')
    );
  return state?.data?.run ? t(state.data.run.state) : '';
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
  const run = state?.data?.run;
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
      className={css['run-summary']!}
      aria-label={t('latestRun')}
      data-state={waitingForUser ? 'waiting' : run?.state}
    >
      <span>{label}</span>
      {run && <time>{elapsed}</time>}
    </div>
  );
}
