import css from '../style.module.css';
import { Button } from '@mini-harness/ui-primitives';
import type { QueueEntry } from '@mini-harness/conversation/stream';
import { notificationLabel } from './notification.ts';

import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';

export function QueueView({
  queue,
  cancel,
  t,
}: {
  queue: readonly QueueEntry[];
  cancel(id?: string): void;
  t: TranslateNS<'conversation'>;
}) {
  return (
    <div id="queuedMessages" className={css['queued-messages']!} hidden={queue.length === 0}>
      {queue.map((item) => {
        const summary =
          notificationLabel(item.origin, t) ?? (item.text || item.attachments[0]?.name || '').slice(0, 180);
        return (
          <div className={css['queue-item']!} key={item.id}>
            <span>
              {t(item.mode)} · {summary}
            </span>
            {item.state === 'failed' && <span role="status">{item.reason ?? t('deliveryFailed')}</span>}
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
