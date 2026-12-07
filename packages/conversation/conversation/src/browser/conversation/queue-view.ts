import type { MessageMode, QueueEntry } from '@mini-harness/conversation-execution/stream';
import { notificationLabel } from './notification.ts';

export const modeLabel: Record<MessageMode, string> = {
  steer: 'Steer',
  interrupt: 'Interrupt',
  queue: 'Queue',
};

export function renderQueue(
  panel: HTMLElement,
  queue: readonly QueueEntry[],
  cancel: (id?: string) => void | Promise<void>,
  retry: (id: string) => void | Promise<void>,
) {
  panel.replaceChildren();
  let pendingCount = 0;
  for (const item of queue) {
    const row = document.createElement('div');
    row.className = 'queue-item';
    const label = document.createElement('span');
    const summary = notificationLabel(item.origin) ?? item.summary;
    label.textContent = modeLabel[item.mode] + ' · ' + summary;
    row.append(label);
    if (item.state === 'failed') {
      const reason = document.createElement('span');
      reason.textContent = item.reason ?? 'Could not deliver';
      reason.setAttribute('role', 'status');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'small-button';
      button.textContent = 'Retry';
      button.setAttribute('aria-label', 'Retry queued message: ' + summary);
      button.onclick = () => void retry(item.id);
      row.append(reason, button);
    } else {
      pendingCount++;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'small-button';
      button.textContent = 'Cancel';
      button.setAttribute('aria-label', 'Cancel queued message: ' + summary);
      button.onclick = () => void cancel(item.id);
      row.append(button);
    }
    panel.append(row);
  }
  if (pendingCount > 1) {
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'small-button';
    clear.textContent = 'Clear queue';
    clear.onclick = () => void cancel();
    panel.append(clear);
  }
  panel.hidden = !panel.childElementCount;
}
