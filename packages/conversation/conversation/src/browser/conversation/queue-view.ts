import { button } from '@mini-harness/ui-components';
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
      row.append(reason);
    } else {
      pendingCount++;
      const action = button('Cancel');
      action.dataset.size = 'compact';
      action.setAttribute('aria-label', 'Cancel queued message: ' + summary);
      action.onclick = () => void cancel(item.id);
      row.append(action);
    }
    panel.append(row);
  }
  if (pendingCount > 1) {
    const clear = button('Clear queue');
    clear.dataset.size = 'compact';
    clear.onclick = () => void cancel();
    panel.append(clear);
  }
  panel.hidden = !panel.childElementCount;
}
