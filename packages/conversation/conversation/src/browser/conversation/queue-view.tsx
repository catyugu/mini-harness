import type { MessageMode, QueueEntry } from '@mini-harness/conversation-execution/stream';
import { notificationLabel } from './notification.ts';

export const modeLabel: Record<MessageMode, string> = {
  steer: 'Steer',
  interrupt: 'Interrupt',
  queue: 'Queue',
};

export function Queue({
  queue,
  cancel,
}: {
  queue: readonly QueueEntry[];
  cancel: (id?: string) => void;
}) {
  return (
    <div id="queuedMessages" className="queued-messages" hidden={!queue.length}>
      {queue.map((item) => {
        const summary = notificationLabel(item.origin) ?? item.summary;
        return (
          <div key={item.id} className="queue-item">
            <span>{modeLabel[item.mode] + ' · ' + summary}</span>
            {item.state === 'failed' ? (
              <span role="status">{item.reason ?? 'Could not deliver'}</span>
            ) : (
              <button
                type="button"
                className="ui-button"
                data-variant="secondary"
                data-size="compact"
                aria-label={'Cancel queued message: ' + summary}
                onClick={() => cancel(item.id)}
              >
                Cancel
              </button>
            )}
          </div>
        );
      })}
      {queue.filter(({ state }) => state !== 'failed').length > 1 && (
        <button
          type="button"
          className="ui-button"
          data-variant="secondary"
          data-size="compact"
          onClick={() => cancel()}
        >
          Clear queue
        </button>
      )}
    </div>
  );
}
