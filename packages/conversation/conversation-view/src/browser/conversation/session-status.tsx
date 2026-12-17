import css from '../style.module.css';
import { useEffect, useState } from 'react';
import type { SessionState } from '@mini-harness/client-sessions/client';
import type { PropsLocale, TranslateNS } from '@mini-harness/ui-slots';

function statusLabel(
  state: Readonly<SessionState> | undefined,
  waitingForUser: boolean,
  t: TranslateNS<'conversation'>,
  text: PropsLocale<'conversation'>['text'],
) {
  if (state?.connection === 'loading') return t('loadingConversation');
  const task = state?.data?.summary.task;
  if (state?.operation === 'cancel' || task?.cancellationRequested) return t('cancelling');
  if (state?.connection === 'reconnecting') return t('reconnecting');
  if (waitingForUser) return t('waiting');
  if (task?.state === 'queued') return t('queued');
  if (task) {
    const activity = state?.data?.records.filter((record) => record.activity).at(-1)?.activity;
    return activity ? text(activity) : t(task.id === state?.data?.run?.id ? 'thinking' : 'working');
  }
  return state?.data?.run ? t(state.data.run.state) : '';
}

export function SessionStatus({
  state,
  waitingForUser,
  t,
  text,
}: {
  state: Readonly<SessionState> | undefined;
  waitingForUser: boolean;
  t: TranslateNS<'conversation'>;
  text: PropsLocale<'conversation'>['text'];
}) {
  const task = state?.data?.summary.task;
  const run = state?.data?.run;
  const current = task ?? run;
  const running = Boolean(task);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  const label = statusLabel(state, waitingForUser, t, text);
  if (!label) return null;

  const end = !task && run?.finishedAt ? Date.parse(run.finishedAt) : now;
  const seconds = current ? Math.max(0, Math.floor((end - Date.parse(current.createdAt)) / 1000)) : 0;
  const elapsed =
    seconds < 60
      ? t('seconds', { count: seconds })
      : t('minutesSeconds', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 });
  return (
    <div
      id="sessionStatus"
      className={css['session-status']!}
      aria-label={t('sessionStatus')}
      data-state={waitingForUser ? 'waiting' : current?.state}
    >
      <span>{label}</span>
      {current && <time>{elapsed}</time>}
    </div>
  );
}
