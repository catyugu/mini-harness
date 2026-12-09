import { Button } from '@mini-harness/ui-components';
import type { MessageMode, QueueEntry } from '@mini-harness/conversation-execution/stream';
import { notificationLabel } from './notification.ts';

export const modeLabel: Record<MessageMode, string> = {
  steer: 'Steer',
  interrupt: 'Interrupt',
  queue: 'Queue',
};

export function QueueView({ queue, cancel }: { queue: readonly QueueEntry[]; cancel(id?: string): void }) {
  return (
    <div id="queuedMessages" className="queued-messages" hidden={queue.length === 0}>
      {queue.map((item) => {
        const summary = notificationLabel(item.origin) ?? item.summary;
        return (
          <div className="queue-item" key={item.id}>
            <span>
              {modeLabel[item.mode]} · {summary}
            </span>
            {item.state === 'failed' ? (
              <span role="status">{item.reason ?? 'Could not deliver'}</span>
            ) : (
              <Button
                data-size="compact"
                aria-label={'Cancel queued message: ' + summary}
                onClick={() => cancel(item.id)}
              >
                Cancel
              </Button>
            )}
          </div>
        );
      })}
      {queue.filter(({ state }) => state !== 'failed').length > 1 && (
        <Button data-size="compact" onClick={() => cancel()}>
          Clear queue
        </Button>
      )}
    </div>
  );
}
