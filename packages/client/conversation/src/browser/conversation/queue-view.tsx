import { Button } from '@mini-harness/ui-components';
import type { QueueEntry } from '@mini-harness/conversation-execution/stream';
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
  const visible = queue.filter((item) => item.mode !== 'steer');
  return (
    <div id="queuedMessages" className="queued-messages" hidden={visible.length === 0}>
      {visible.map((item) => {
        const summary =
          notificationLabel(item.origin, t) ?? (item.text || item.attachments[0]?.name || '').slice(0, 180);
        return (
          <div className="queue-item" key={item.id}>
            <span>
              {t(item.mode)} · {summary}
            </span>
            {item.state === 'failed' ? (
              <span role="status">{item.reason ?? t('deliveryFailed')}</span>
            ) : (
              <Button
                data-size="compact"
                aria-label={t('cancelQueued', { summary })}
                onClick={() => cancel(item.id)}
              >
                {t('cancel')}
              </Button>
            )}
          </div>
        );
      })}
      {visible.filter(({ state }) => state !== 'failed').length > 1 && (
        <Button data-size="compact" onClick={() => cancel()}>
          {t('clearQueue')}
        </Button>
      )}
    </div>
  );
}
