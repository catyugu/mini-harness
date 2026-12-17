import css from '../style.module.css';
import { Button } from '@mini-harness/ui-primitives';
import type { InboxEntry } from '@mini-harness/conversation-stream';
import { notificationLabel } from './notification.ts';

import type { TranslateNS } from '@mini-harness/ui-slots';

export function QueueView({
  queue,
  summarize,
  cancel,
  t,
}: {
  queue: readonly InboxEntry[];
  summarize(parts: Readonly<Record<string, unknown>>): string | undefined;
  cancel(id?: string): void;
  t: TranslateNS<'conversation'>;
}) {
  return (
    <div id="queuedMessages" className={css['queued-messages']!} hidden={queue.length === 0}>
      {queue.map((item) => {
        const content = summarize(item.parts);
        const summary =
          notificationLabel(item.origin, t) ?? [item.text, content].filter(Boolean).join(' · ').slice(0, 180);
        return (
          <div className={css['queue-item']!} key={item.id}>
            <span>
              {t(item.mode)} · {summary}
            </span>
            {item.state === 'failed' && <span role="status">{item.reason}</span>}
            <Button size="sm" aria-label={t('cancelQueued', { summary })} onClick={() => cancel(item.id)}>
              {t('cancel')}
            </Button>
          </div>
        );
      })}
      {queue.length > 1 && (
        <Button size="sm" onClick={() => cancel()}>
          {t('clearQueue')}
        </Button>
      )}
    </div>
  );
}
